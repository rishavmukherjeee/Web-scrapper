import puppeteer, { Browser, Page } from 'puppeteer';
import * as cheerio from 'cheerio';
import { CaseData } from '../database/enhanced-db.js';

export interface ScrapingConfig {
  timeout: number;
  delay: number;
  headless: boolean;
  maxRetries: number;
  userAgents: string[];
}

export interface CourtConfig {
  id: string;
  name: string;
  baseUrl: string;
  selectors: {
    caseTypeSelect?: string;
    caseNumberInput?: string;
    filingYearSelect?: string;
    submitButton?: string;
    captchaInput?: string;
    resultContainer?: string;
    errorContainer?: string;
  };
  parser: (content: string, searchParams: any) => Promise<CaseData>;
}

export interface SearchParams {
  caseType: string;
  caseNumber: string;
  filingYear: string;
  captchaToken?: string;
  courtId?: string;
}

export class EnhancedCourtScraper {
  private browser: Browser | null = null;
  private config: ScrapingConfig;
  private courts: Map<string, CourtConfig> = new Map();

  constructor(config: ScrapingConfig) {
    this.config = config;
    this.initializeCourts();
  }

  private initializeCourts(): void {
    // Delhi High Court Configuration
    this.courts.set('delhi_high_court', {
      id: 'delhi_high_court',
      name: 'Delhi High Court',
      baseUrl: 'https://delhihighcourt.nic.in/case_status.asp',
      selectors: {
        caseTypeSelect: 'select[name="case_type"]',
        caseNumberInput: 'input[name="case_no"]',
        filingYearSelect: 'select[name="case_year"]',
        submitButton: 'input[type="submit"]',
        captchaInput: 'input[name="captcha"]',
        resultContainer: '.case-details, table',
        errorContainer: 'font[color="red"], .error'
      },
      parser: this.parseDelhiHighCourtResponse.bind(this)
    });

    // Mumbai High Court Configuration (example)
    this.courts.set('mumbai_high_court', {
      id: 'mumbai_high_court',
      name: 'Mumbai High Court',
      baseUrl: 'https://bombayhighcourt.nic.in/case_status.asp',
      selectors: {
        caseTypeSelect: 'select[name="petition_type"]',
        caseNumberInput: 'input[name="petition_no"]',
        filingYearSelect: 'select[name="petition_year"]',
        submitButton: 'input[type="submit"]',
        resultContainer: '.case-info',
        errorContainer: '.error-msg'
      },
      parser: this.parseMumbaiHighCourtResponse.bind(this)
    });
  }

  async initialize(): Promise<void> {
    if (this.browser) return;

    try {
      this.browser = await puppeteer.launch({
        headless: this.config.headless,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-accelerated-2d-canvas',
          '--no-first-run',
          '--no-zygote',
          '--disable-gpu',
          '--disable-web-security',
          '--disable-features=VizDisplayCompositor'
        ],
        defaultViewport: {
          width: 1366,
          height: 768
        }
      });
    } catch (error) {
      throw new Error(`Failed to initialize browser: ${error}`);
    }
  }

  async searchCase(params: SearchParams): Promise<CaseData> {
    const courtId = params.courtId || 'delhi_high_court';
    const court = this.courts.get(courtId);
    
    if (!court) {
      throw new Error(`Unsupported court: ${courtId}`);
    }

    if (!this.browser) {
      await this.initialize();
    }

    let page: Page | null = null;
    let retryCount = 0;

    while (retryCount < this.config.maxRetries) {
      try {
        page = await this.browser!.newPage();
        
        // Set random user agent
        const userAgent = this.config.userAgents[
          Math.floor(Math.random() * this.config.userAgents.length)
        ];
        await page.setUserAgent(userAgent);

        // Set additional headers to appear more human-like
        await page.setExtraHTTPHeaders({
          'Accept-Language': 'en-US,en;q=0.9',
          'Accept-Encoding': 'gzip, deflate, br',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
          'Upgrade-Insecure-Requests': '1',
          'Sec-Fetch-Dest': 'document',
          'Sec-Fetch-Mode': 'navigate',
          'Sec-Fetch-Site': 'none'
        });

        // Navigate to court website
        await page.goto(court.baseUrl, {
          waitUntil: 'networkidle2',
          timeout: this.config.timeout
        });

        // Wait for page to stabilize
        await new Promise(resolve => setTimeout(resolve, this.config.delay));

        // Fill the form
        await this.fillSearchForm(page, court, params);

        // Submit and wait for results
        const response = await this.submitForm(page, court);

        // Parse the response
        const caseData = await court.parser(response, params);

        // Close the page
        await page.close();

        return caseData;

      } catch (error) {
        if (page) {
          await page.close().catch(() => {});
        }

        retryCount++;
        
        if (retryCount >= this.config.maxRetries) {
          throw new Error(`Failed to scrape after ${this.config.maxRetries} attempts: ${error}`);
        }

        // Wait before retrying with exponential backoff
        await new Promise(resolve => 
          setTimeout(resolve, this.config.delay * Math.pow(2, retryCount))
        );
      }
    }

    throw new Error('Unexpected end of retry loop');
  }

  private async fillSearchForm(page: Page, court: CourtConfig, params: SearchParams): Promise<void> {
    // Wait for form elements
    if (court.selectors.caseTypeSelect) {
      await page.waitForSelector(court.selectors.caseTypeSelect, { timeout: 10000 });
      await page.select(court.selectors.caseTypeSelect, params.caseType);
    }

    if (court.selectors.caseNumberInput) {
      await page.waitForSelector(court.selectors.caseNumberInput, { timeout: 10000 });
      await page.type(court.selectors.caseNumberInput, params.caseNumber);
    }

    if (court.selectors.filingYearSelect) {
      await page.waitForSelector(court.selectors.filingYearSelect, { timeout: 10000 });
      await page.select(court.selectors.filingYearSelect, params.filingYear);
    }

    // Handle CAPTCHA if provided
    if (params.captchaToken && court.selectors.captchaInput) {
      const captchaField = await page.$(court.selectors.captchaInput);
      if (captchaField) {
        await page.type(court.selectors.captchaInput, params.captchaToken);
      }
    }

    // Add random delay to appear more human-like
    await new Promise(resolve => setTimeout(resolve, 1000 + Math.random() * 2000));
  }

  private async submitForm(page: Page, court: CourtConfig): Promise<string> {
    if (!court.selectors.submitButton) {
      throw new Error('Submit button selector not defined for court');
    }

    // Submit the form
    await Promise.all([
      page.waitForNavigation({ 
        waitUntil: 'networkidle2', 
        timeout: this.config.timeout 
      }),
      page.click(court.selectors.submitButton)
    ]);

    // Get page content
    const content = await page.content();

    // Check for errors
    if (court.selectors.errorContainer) {
      const errorElement = await page.$(court.selectors.errorContainer);
      if (errorElement) {
        const errorText = await page.evaluate(el => el.textContent, errorElement);
        if (errorText && errorText.toLowerCase().includes('no case found')) {
          throw new Error('No case found with the provided details');
        }
        if (errorText && errorText.toLowerCase().includes('captcha')) {
          throw new Error('CAPTCHA verification required');
        }
      }
    }

    return content;
  }

  private async parseDelhiHighCourtResponse(content: string, params: SearchParams): Promise<CaseData> {
    const $ = cheerio.load(content);
    
    const caseData: CaseData = {
      id: `${params.caseType}-${params.caseNumber}-${params.filingYear}`,
      caseNumber: `${params.caseType} ${params.caseNumber}/${params.filingYear}`,
      caseType: params.caseType,
      filingYear: params.filingYear,
      courtId: 'delhi_high_court',
      parties: {
        petitioner: '',
        respondent: ''
      },
      filingDate: '',
      nextHearingDate: '',
      status: '',
      orders: [],
      lastUpdated: new Date().toISOString(),
      metadata: {
        scrapedAt: new Date().toISOString(),
        sourceUrl: 'Delhi High Court'
      }
    };

    // Enhanced parsing logic
    const tables = $('table');
    
    tables.each((i, table) => {
      const $table = $(table);
      const rows = $table.find('tr');
      
      rows.each((j, row) => {
        const $row = $(row);
        const cells = $row.find('td, th');
        
        if (cells.length >= 2) {
          const label = $(cells[0]).text().trim().toLowerCase();
          const value = $(cells[1]).text().trim();
          
          if (label.includes('petitioner') || label.includes('plaintiff')) {
            caseData.parties.petitioner = value;
          } else if (label.includes('respondent') || label.includes('defendant')) {
            caseData.parties.respondent = value;
          } else if (label.includes('filing date') || label.includes('institution')) {
            caseData.filingDate = this.parseDate(value);
          } else if (label.includes('next date') || label.includes('hearing')) {
            caseData.nextHearingDate = this.parseDate(value);
          } else if (label.includes('status')) {
            caseData.status = value;
          }
        }
      });
    });

    // Extract PDF links with better parsing
    const pdfLinks = $('a[href*=".pdf"], a[href*="viewpdf"], a[href*="order"], a[href*="judgment"]');
    pdfLinks.each((i, link) => {
      const $link = $(link);
      const href = $link.attr('href');
      const text = $link.text().trim();
      
      if (href && text && href.length > 5) {
        let fullUrl = href;
        if (!href.startsWith('http')) {
          fullUrl = new URL(href, 'https://delhihighcourt.nic.in').toString();
        }
        
        caseData.orders.push({
          date: this.extractDateFromText(text) || 'Unknown',
          title: text,
          pdfUrl: fullUrl,
          orderType: this.classifyOrderType(text)
        });
      }
    });

    // Fallback parsing using text analysis
    if (!caseData.parties.petitioner && !caseData.parties.respondent) {
      this.parsePartiesFromText($('body').text(), caseData);
    }

    // Validate and clean data
    this.validateCaseData(caseData);

    return caseData;
  }

  private async parseMumbaiHighCourtResponse(content: string, params: SearchParams): Promise<CaseData> {
    // Placeholder implementation for Mumbai High Court
    const $ = cheerio.load(content);
    
    const caseData: CaseData = {
      id: `${params.caseType}-${params.caseNumber}-${params.filingYear}`,
      caseNumber: `${params.caseType} ${params.caseNumber}/${params.filingYear}`,
      caseType: params.caseType,
      filingYear: params.filingYear,
      courtId: 'mumbai_high_court',
      parties: { petitioner: '', respondent: '' },
      filingDate: '',
      nextHearingDate: '',
      status: '',
      orders: [],
      lastUpdated: new Date().toISOString()
    };

    // Add Mumbai-specific parsing logic here
    return caseData;
  }

  private parseDate(dateStr: string): string {
    if (!dateStr) return '';
    
    // Handle various date formats
    const formats = [
      /(\d{1,2})[-\/](\d{1,2})[-\/](\d{2,4})/,
      /(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{2,4})/,
      /([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{2,4})/
    ];

    for (const format of formats) {
      const match = dateStr.match(format);
      if (match) {
        return match[0];
      }
    }

    return dateStr;
  }

  private extractDateFromText(text: string): string | null {
    const dateRegex = /(\d{1,2}[-\/]\d{1,2}[-\/]\d{2,4})|(\d{1,2}\s+[A-Za-z]{3,9}\s+\d{2,4})/g;
    const match = text.match(dateRegex);
    return match ? match[0] : null;
  }

  private classifyOrderType(text: string): string {
    const lowerText = text.toLowerCase();
    
    if (lowerText.includes('judgment') || lowerText.includes('judgement')) {
      return 'judgment';
    } else if (lowerText.includes('order')) {
      return 'order';
    } else if (lowerText.includes('notice')) {
      return 'notice';
    } else if (lowerText.includes('interim')) {
      return 'interim_order';
    }
    
    return 'document';
  }

  private parsePartiesFromText(text: string, caseData: CaseData): void {
    const lines = text.split('\n').map(line => line.trim()).filter(line => line);
    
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

  private validateCaseData(caseData: CaseData): void {
    // Clean and validate data
    if (caseData.parties.petitioner) {
      caseData.parties.petitioner = caseData.parties.petitioner.replace(/\s+/g, ' ').trim();
    }
    
    if (caseData.parties.respondent) {
      caseData.parties.respondent = caseData.parties.respondent.replace(/\s+/g, ' ').trim();
    }
    
    // Remove duplicate orders
    const uniqueOrders: Array<{
      date: string;
      title: string;
      pdfUrl: string;
      orderType?: string;
    }> = [];
    const seenUrls = new Set();
    
    for (const order of caseData.orders) {
      if (!seenUrls.has(order.pdfUrl)) {
        seenUrls.add(order.pdfUrl);
        uniqueOrders.push(order);
      }
    }
    
    caseData.orders = uniqueOrders;
  }

  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
    }
  }

  // Health check method
  async healthCheck(): Promise<{ status: string; courts: string[]; browserStatus: string }> {
    return {
      status: 'healthy',
      courts: Array.from(this.courts.keys()),
      browserStatus: this.browser ? 'initialized' : 'not_initialized'
    };
  }

  // Get supported courts
  getSupportedCourts(): CourtConfig[] {
    return Array.from(this.courts.values()).map(court => ({
      ...court,
      parser: undefined as any // Don't expose parser function
    }));
  }
}

export default EnhancedCourtScraper;
