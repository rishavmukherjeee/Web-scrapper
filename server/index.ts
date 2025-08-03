import express from 'express';
import puppeteer, { Browser } from 'puppeteer';
import * as tesseract from 'tesseract.js';
import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import * as cheerio from 'cheerio';

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

interface CaseSearchParams {
  caseType: string;
  caseNumber: string;
  filingYear: string;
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
  orders: Array<{ date: string; title: string; pdfUrl: string }>;
  lastUpdated: string;
}

async function scrapeDelhiHighCourt(params: CaseSearchParams): Promise<CaseData> {
  let browser: Browser | null = null;

  try {
    browser = await puppeteer.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });

    const page = await browser.newPage();
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36');
    await page.goto('https://delhihighcourt.nic.in/app/get-case-type-status', {
      waitUntil: 'networkidle2',
      timeout: 30000
    });

    // Wait for the captcha code span and extract its text
    await page.waitForSelector('#captcha-code', { timeout: 10000 });
    const solvedCaptcha = await page.$eval('#captcha-code', el => el.textContent?.trim() || '');
    if (!solvedCaptcha) throw new Error('Captcha code not found or empty');
    console.log(`[CAPTCHA] Extracted: ${solvedCaptcha}`);


    // Wait for the dropdown to appear after CAPTCHA
    let dropdownFound = true;
    try {
      await page.waitForSelector('#case_type', { timeout: 10000 });
    } catch {
      dropdownFound = false;
    }
    let dropdownHtml: string | null = null;
    if (dropdownFound) {
      dropdownHtml = await page.$eval('#case_type', el => el.outerHTML).catch(() => null);
      console.log('[DEBUG] #case_type HTML:', dropdownHtml);
    } else {
      console.error('[ERROR] #case_type dropdown not found on page after waiting. Dumping page HTML for debug.');
      const fullHtml = await page.content();
      console.log('[DEBUG] PAGE HTML:', fullHtml);
    }
    // Validate and log available dropdown values
    const caseTypeOptions = await page.$$eval('#case_type option', opts => opts.map(o => ({ value: o.value, text: o.textContent?.trim() })));
    console.log('[DEBUG] Available case types:', caseTypeOptions);
    // Accept either value or display text
    let selectedValue = params.caseType;
    let found = caseTypeOptions.find(opt => opt.value === params.caseType);
    if (!found) {
      // Try to match by display text (case-insensitive)
      const byText = caseTypeOptions.find(opt => opt.text?.toLowerCase() === params.caseType.toLowerCase());
      if (byText) {
        selectedValue = byText.value;
        found = byText;
        console.log(`[DEBUG] Mapped display text '${params.caseType}' to value '${selectedValue}'`);
      }
    }
    if (!found) {
      throw new Error(`Invalid caseType: '${params.caseType}'. Available values: ${caseTypeOptions.map(o => `${o.value} (${o.text})`).join(', ')}`);
    }
    await page.select('#case_type', selectedValue);
    await page.type('#case_number', params.caseNumber);
    await page.type('#case_year', params.filingYear);
    await page.type('#captchaInput', solvedCaptcha);
    // Log filled values
    console.log('[DEBUG] Form filled:', {
      caseType: params.caseType,
      caseNumber: params.caseNumber,
      filingYear: params.filingYear,
      solvedCaptcha
    });

    await page.click('#search');
    // Wait for a row where the first cell is '1' (S.No. = 1) and not .dt-empty
    await page.waitForFunction(() => {
      const table = document.querySelector('.table');
      if (!table) return false;
      const tbody = table.querySelector('tbody');
      if (!tbody) return false;
      const rows = Array.from(tbody.querySelectorAll('tr')).filter(row => !row.classList.contains('dt-empty'));
      if (!rows.length) return false;
      // Check if any row's first cell is '1' (with null check)
      return rows.some(row => {
        const td = row.querySelector('td');
        return td && td.textContent && td.textContent.trim() === '1';
      });
    }, { timeout: 20000 });

    // Add a short delay to ensure DOM is fully updated
    await new Promise(res => setTimeout(res, 1000));

    const html = await page.content();
    const $ = cheerio.load(html);
    const table = $('.table');
    const tableHtml = table.html();
    console.log('[DEBUG] Results table HTML:', tableHtml);

    // Log all row HTMLs for debug
    table.find('tbody tr').each((i, el) => {
      console.log(`[DEBUG] Row ${i} HTML:`, $(el).html());
    });

    // Check for 'No data available in table' or 'No Record Found'
    if (table.text().includes('No data available in table') || table.text().includes('No Record Found')) {
      throw new Error('No case found with the provided details');
    }

    // Parse the first data row where S.No. = 1
    const row = table.find('tbody tr').filter((i, el) => $(el).find('td').first().text().trim() === '1').first();
    const columns = row.find('td');
    // Defensive: check column count
    if (columns.length < 4) {
      throw new Error('Unexpected table structure: not enough columns');
    }

    // Column 1: S.No. (skip)
    // Column 2: Diary No. / Case No.[STATUS]
    // Column 3: Petitioner Vs. Respondent
    // Column 4: Listing Date / Court No.

    // Extract case number and status
    const caseNumberStatusHtml = columns.eq(1).html() || '';
    // Extract case number (e.g., W.P.(C) - 1234 / 2024)
    const caseNumberMatch = caseNumberStatusHtml.match(/([A-Z.()]+)\s*-\s*(\d+)\s*\/\s*(\d{4})/);
    let caseNumber = '';
    let caseType = params.caseType;
    let filingYear = params.filingYear;
    if (caseNumberMatch) {
      caseType = caseNumberMatch[1];
      caseNumber = caseNumberMatch[2];
      filingYear = caseNumberMatch[3];
    }
    // Extract status (e.g., [PENDING])
    const statusMatch = caseNumberStatusHtml.match(/\[(.*?)\]/);
    const status = statusMatch ? statusMatch[1] : '';






    // Extract parties (replace <br> with newlines, then split by VS.)
    let partiesHtml = columns.eq(2).html() || '';
    partiesHtml = partiesHtml.replace(/<br\s*\/?>/gi, '\n');
    const partiesText = cheerio.load(`<div>${partiesHtml}</div>`)('div').text().replace(/\s+/g, ' ').trim();
    // Try to split by 'VS.' or 'Vs.' (robust)
    let petitioner = '';
    let respondent = '';
    const vsSplit = partiesText.split(/\bVS?\.?\b/i);
    if (vsSplit.length === 2) {
      petitioner = vsSplit[0].trim();
      respondent = vsSplit[1].trim();
    } else {
      petitioner = partiesText;
    }

    // Extract dates from column 3
    const listingText = columns.eq(3).text();
    // Next Date: NA\nLast Date: 27/11/2025\nCOURT NO:
    let filingDate = '';
    let nextHearingDate = '';
    let lastUpdated = '';
    const lastDateMatch = listingText.match(/Last Date:\s*([\d/]+)/i);
    if (lastDateMatch) {
      lastUpdated = lastDateMatch[1];
    }
    const nextDateMatch = listingText.match(/Next Date:\s*([^\n]+)/i);
    if (nextDateMatch) {
      nextHearingDate = nextDateMatch[1].trim();
    }
    // No explicit filing date in this table, leave blank

    // Extract orders as array of objects with title, date, pdfUrl (now lastUpdated is set)
    let orders: Array<{ date: string; title: string; pdfUrl: string }> = [];
    columns.eq(1).find('a').each((_, el) => {
      const link = $(el).attr('href');
      let title = $(el).text().trim() || 'Order';
      // Only include real order links (with href and likely 'Orders' in text or href)
      if (link && (title.toLowerCase().includes('order') || link.includes('/case-type-status-details/'))) {
        let date = lastUpdated || '';
        orders.push({
          date,
          title,
          pdfUrl: link.startsWith('http') ? link : `https://delhihighcourt.nic.in${link}`
        });
      }
    });

    console.log('[DEBUG] Extracted:', { petitioner, respondent, filingDate, nextHearingDate, status, orders, lastUpdated });

    const caseData: CaseData = {
      id: uuidv4(),
      caseNumber: `${caseType} ${caseNumber}/${filingYear}`,
      caseType,
      filingYear,
      parties: {
        petitioner,
        respondent
      },
      filingDate,
      nextHearingDate,
      status,
      orders,
      lastUpdated
    };

    return caseData;
  } catch (error) {
    console.error('[ERROR]', error);
    // Add more descriptive error for client
    if (error instanceof Error) {
      throw new Error(`[Scraper] ${error.message}`);
    } else {
      throw error;
    }
  } finally {
    if (browser) await browser.close();
  }
}

const caseStatusHandler = async (req, res) => {
  const { caseType, caseNumber, filingYear } = req.body;

  if (!caseType || !caseNumber || !filingYear) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  try {
    const caseData = await scrapeDelhiHighCourt({ caseType, caseNumber, filingYear });
    return res.status(200).json({ success: true, data: caseData });
  } catch (error: any) {
    return res.status(500).json({ success: false, error: error.message || 'Something went wrong' });
  }
};

app.post('/api/case-status', caseStatusHandler);
app.post('/api/search-case', caseStatusHandler);



import axios from 'axios';

// Proxy PDF download endpoint
app.get('/api/download-pdf', async (req, res) => {
  const pdfUrl = req.query.url as string;
  if (!pdfUrl || !pdfUrl.startsWith('http')) {
    return res.status(400).json({ error: 'Invalid or missing PDF URL' });
  }
  try {
    const response = await axios.get(pdfUrl, {
      responseType: 'stream',
      headers: {
        'User-Agent': req.headers['user-agent'] || 'Mozilla/5.0',
        'Accept': 'application/pdf',
      },
      maxRedirects: 5
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="order.pdf"');
    response.data.pipe(res);
  } catch (err) {
    res.status(500).json({ error: 'Failed to download PDF' });
  }
});

app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
