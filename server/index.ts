import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { RateLimiterMemory } from 'rate-limiter-flexible';
import puppeteer from 'puppeteer';
import * as cheerio from 'cheerio';
import sqlite3 from 'sqlite3';
import { promisify } from 'util';
import path from 'path';
import fs from 'fs';
import axios from 'axios';

// Database setup
const DB_PATH = path.join(process.cwd(), 'court_cases.db');
const db = new sqlite3.Database(DB_PATH);

// Promisify database methods
const dbRun = promisify(db.run.bind(db));
const dbGet = promisify(db.get.bind(db));
const dbAll = promisify(db.all.bind(db));

// Initialize database schema
async function initDatabase() {
  await dbRun(`
    CREATE TABLE IF NOT EXISTS search_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      case_type TEXT NOT NULL,
      case_number TEXT NOT NULL,
      filing_year TEXT NOT NULL,
      search_timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
      success BOOLEAN NOT NULL,
      raw_response TEXT,
      parsed_data TEXT,
      error_message TEXT,
      ip_address TEXT,
      user_agent TEXT
    )
  `);
  
  await dbRun(`
    CREATE INDEX IF NOT EXISTS idx_search_logs_timestamp 
    ON search_logs(search_timestamp)
  `);
  
  console.log('Database initialized successfully');
}

// Rate limiter - 10 requests per minute per IP
const rateLimiter = new RateLimiterMemory({
  keyGenerator: (req) => req.ip,
  points: 10,
  duration: 60,
});

const app = express();
const PORT = process.env.PORT || 3001;

// Middleware
app.use(helmet({
  contentSecurityPolicy: false, // Allow inline scripts for development
}));
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// Rate limiting middleware
app.use(async (req, res, next) => {
  try {
    await rateLimiter.consume(req.ip);
    next();
  } catch (rejRes) {
    res.status(429).json({
      success: false,
      error: 'Too many requests. Please try again later.',
      retryAfter: Math.round(rejRes.msBeforeNext / 1000)
    });
  }
});

interface CaseSearchParams {
  caseType: string;
  caseNumber: string;
  filingYear: string;
  captchaToken?: string;
}

interface CaseData {
  id: string;
  caseNumber: string;
  caseType: string;
  filingYear: string;
  parties: {
    petitioner: string;
    respondent: string;
  };
  filingDate: string;
  nextHearingDate: string;
  status: string;
  orders: Array<{
    date: string;
    title: string;
    pdfUrl: string;
  }>;
  lastUpdated: string;
}

// Web scraping function for Delhi High Court
async function scrapeDelhiHighCourt(params: CaseSearchParams): Promise<CaseData> {
  let browser;
  
  try {
    browser = await puppeteer.launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-accelerated-2d-canvas',
        '--no-first-run',
        '--no-zygote',
        '--disable-gpu'
      ]
    });

    const page = await browser.newPage();
    
    // Set realistic user agent
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
    
    // Navigate to Delhi High Court case status page
    await page.goto('https://delhihighcourt.nic.in/case_status.asp', {
      waitUntil: 'networkidle2',
      timeout: 30000
    });

    // Fill in the form
    await page.waitForSelector('select[name="case_type"]', { timeout: 10000 });
    await page.select('select[name="case_type"]', params.caseType);
    
    await page.type('input[name="case_no"]', params.caseNumber);
    await page.select('select[name="case_year"]', params.filingYear);

    // Handle CAPTCHA if required
    if (params.captchaToken) {
      const captchaField = await page.$('input[name="captcha"]');
      if (captchaField) {
        await page.type('input[name="captcha"]', params.captchaToken);
      }
    }

    // Submit the form
    await page.click('input[type="submit"]');
    
    // Wait for results page
    await page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 15000 });

    // Get page content
    const content = await page.content();
    const $ = cheerio.load(content);

    // Check for error messages
    const errorMsg = $('font[color="red"]').text().trim();
    if (errorMsg && errorMsg.toLowerCase().includes('no case found')) {
      throw new Error('No case found with the provided details');
    }

    // Parse case details
    const caseData: CaseData = {
      id: `${params.caseType}-${params.caseNumber}-${params.filingYear}`,
      caseNumber: `${params.caseType} ${params.caseNumber}/${params.filingYear}`,
      caseType: params.caseType,
      filingYear: params.filingYear,
      parties: {
        petitioner: '',
        respondent: ''
      },
      filingDate: '',
      nextHearingDate: '',
      status: '',
      orders: [],
      lastUpdated: new Date().toISOString()
    };

    // Extract case information from tables
    const tables = $('table');
    
    tables.each((i, table) => {
      const $table = $(table);
      const rows = $table.find('tr');
      
      rows.each((j, row) => {
        const $row = $(row);
        const cells = $row.find('td');
        
        if (cells.length >= 2) {
          const label = $(cells[0]).text().trim().toLowerCase();
          const value = $(cells[1]).text().trim();
          
          if (label.includes('petitioner') || label.includes('plaintiff')) {
            caseData.parties.petitioner = value;
          } else if (label.includes('respondent') || label.includes('defendant')) {
            caseData.parties.respondent = value;
          } else if (label.includes('filing date') || label.includes('institution')) {
            caseData.filingDate = value;
          } else if (label.includes('next date') || label.includes('hearing')) {
            caseData.nextHearingDate = value;
          } else if (label.includes('status')) {
            caseData.status = value;
          }
        }
      });
    });

    // Extract PDF links for orders/judgments
    const pdfLinks = $('a[href*=".pdf"], a[href*="viewpdf"]');
    pdfLinks.each((i, link) => {
      const $link = $(link);
      const href = $link.attr('href');
      const text = $link.text().trim();
      
      if (href && text) {
        let fullUrl = href;
        if (!href.startsWith('http')) {
          fullUrl = new URL(href, 'https://delhihighcourt.nic.in').toString();
        }
        
        caseData.orders.push({
          date: extractDateFromText(text) || 'Unknown',
          title: text,
          pdfUrl: fullUrl
        });
      }
    });

    // Fallback: try to extract basic info from page text if table parsing failed
    if (!caseData.parties.petitioner && !caseData.parties.respondent) {
      const pageText = $('body').text();
      const lines = pageText.split('\n').map(line => line.trim()).filter(line => line);
      
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].toLowerCase();
        if (line.includes('v/s') || line.includes('vs') || line.includes('versus')) {
          const parts = lines[i].split(/\s+(?:v\/s|vs|versus)\s+/i);
          if (parts.length >= 2) {
            caseData.parties.petitioner = parts[0].trim();
            caseData.parties.respondent = parts[1].trim();
            break;
          }
        }
      }
    }

    return caseData;

  } catch (error) {
    console.error('Scraping error:', error);
    throw error;
  } finally {
    if (browser) {
      await browser.close();
    }
  }
}

// Helper function to extract dates from text
function extractDateFromText(text: string): string | null {
  const dateRegex = /(\d{1,2}[-\/]\d{1,2}[-\/]\d{2,4})|(\d{1,2}\s+[A-Za-z]{3,9}\s+\d{2,4})/g;
  const match = text.match(dateRegex);
  return match ? match[0] : null;
}

// API endpoint for case search
app.post('/api/search-case', async (req, res) => {
  const startTime = Date.now();
  const { caseType, caseNumber, filingYear, captchaToken } = req.body as CaseSearchParams;
  
  const clientIP = req.ip || req.connection.remoteAddress || 'unknown';
  const userAgent = req.get('User-Agent') || 'unknown';

  try {
    // Validate input
    if (!caseType || !caseNumber || !filingYear) {
      await dbRun(
        `INSERT INTO search_logs 
         (case_type, case_number, filing_year, success, error_message, ip_address, user_agent) 
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [caseType || '', caseNumber || '', filingYear || '', false, 'Missing required fields', clientIP, userAgent]
      );
      
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: caseType, caseNumber, and filingYear are required'
      });
    }

    console.log(`Searching for case: ${caseType} ${caseNumber}/${filingYear}`);

    // Attempt to scrape case data
    const caseData = await scrapeDelhiHighCourt({
      caseType,
      caseNumber,
      filingYear,
      captchaToken
    });

    // Log successful search
    await dbRun(
      `INSERT INTO search_logs 
       (case_type, case_number, filing_year, success, parsed_data, ip_address, user_agent) 
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [caseType, caseNumber, filingYear, true, JSON.stringify(caseData), clientIP, userAgent]
    );

    const responseTime = Date.now() - startTime;
    console.log(`Case search completed in ${responseTime}ms`);

    res.json({
      success: true,
      data: caseData
    });

  } catch (error) {
    console.error('Search error:', error);
    
    const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred';
    
    // Log failed search
    await dbRun(
      `INSERT INTO search_logs 
       (case_type, case_number, filing_year, success, error_message, ip_address, user_agent) 
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [caseType, caseNumber, filingYear, false, errorMessage, clientIP, userAgent]
    );

    // Return appropriate error response
    if (errorMessage.includes('No case found')) {
      res.status(404).json({
        success: false,
        error: 'No case found with the provided details. Please verify the case type, number, and filing year.'
      });
    } else if (errorMessage.includes('timeout') || errorMessage.includes('navigation')) {
      res.status(503).json({
        success: false,
        error: 'The court website is currently unavailable. Please try again later.'
      });
    } else if (errorMessage.includes('captcha') || errorMessage.includes('CAPTCHA')) {
      res.status(400).json({
        success: false,
        error: 'CAPTCHA verification required. Please solve the CAPTCHA on the court website and provide the token.'
      });
    } else {
      res.status(500).json({
        success: false,
        error: 'An error occurred while searching for the case. Please try again later.'
      });
    }
  }
});

// PDF download proxy endpoint
app.get('/api/download-pdf', async (req, res) => {
  const { url } = req.query;
  
  if (!url || typeof url !== 'string') {
    return res.status(400).json({
      success: false,
      error: 'PDF URL is required'
    });
  }

  try {
    // Validate URL is from allowed domains
    const allowedDomains = ['delhihighcourt.nic.in', 'districts.ecourts.gov.in'];
    const urlObj = new URL(url);
    
    if (!allowedDomains.some(domain => urlObj.hostname.includes(domain))) {
      return res.status(403).json({
        success: false,
        error: 'PDF download not allowed from this domain'
      });
    }

    console.log(`Downloading PDF from: ${url}`);

    const response = await axios.get(url, {
      responseType: 'stream',
      timeout: 30000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });

    // Set appropriate headers
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="court-document.pdf"');
    res.setHeader('Cache-Control', 'no-cache');

    // Pipe the PDF stream to response
    response.data.pipe(res);

  } catch (error) {
    console.error('PDF download error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to download PDF. The document may not be available.'
    });
  }
});

// Health check endpoint
app.get('/api/health', async (req, res) => {
  try {
    // Check database connection
    await dbGet('SELECT 1');
    
    // Check recent search success rate
    const recentSearches = await dbAll(`
      SELECT success, COUNT(*) as count 
      FROM search_logs 
      WHERE search_timestamp > datetime('now', '-1 hour')
      GROUP BY success
    `);

    const stats = {
      status: 'healthy',
      database: 'connected',
      recentSearches: recentSearches.reduce((acc, row) => {
        acc[row.success ? 'successful' : 'failed'] = row.count;
        return acc;
      }, { successful: 0, failed: 0 })
    };

    res.json(stats);
  } catch (error) {
    res.status(500).json({
      status: 'unhealthy',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// Admin endpoint to view search logs (basic implementation)
app.get('/api/admin/logs', async (req, res) => {
  try {
    const { limit = 50, offset = 0 } = req.query;
    
    const logs = await dbAll(`
      SELECT id, case_type, case_number, filing_year, search_timestamp, 
             success, error_message, ip_address
      FROM search_logs 
      ORDER BY search_timestamp DESC 
      LIMIT ? OFFSET ?
    `, [Number(limit), Number(offset)]);

    const totalCount = await dbGet('SELECT COUNT(*) as count FROM search_logs');

    res.json({
      logs,
      pagination: {
        total: totalCount.count,
        limit: Number(limit),
        offset: Number(offset)
      }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: 'Failed to retrieve logs'
    });
  }
});

// Error handling middleware
app.use((err: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('Unhandled error:', err);
  res.status(500).json({
    success: false,
    error: 'Internal server error'
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: 'Endpoint not found'
  });
});

// Initialize database and start server
async function startServer() {
  try {
    await initDatabase();
    
    app.listen(PORT, () => {
      console.log(`🚀 Court Case Lookup API server running on port ${PORT}`);
      console.log(`📊 Health check: http://localhost:${PORT}/api/health`);
      console.log(`🔍 Case search: POST http://localhost:${PORT}/api/search-case`);
      console.log(`📄 PDF download: GET http://localhost:${PORT}/api/download-pdf?url=<pdf_url>`);
      console.log(`📝 Admin logs: GET http://localhost:${PORT}/api/admin/logs`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\n🛑 Shutting down gracefully...');
  db.close((err) => {
    if (err) {
      console.error('Error closing database:', err);
    } else {
      console.log('📝 Database connection closed.');
    }
    process.exit(0);
  });
});

startServer();