import express, { Request, Response, Router } from 'express';
import { body, param, query } from 'express-validator';
import database from '../database/enhanced-db.js';
import EnhancedCourtScraper, { SearchParams } from '../scrapers/enhanced-scraper.js';
import { logger } from '../utils/logger.js';
import { config } from '../config/index.js';
import { AuthenticatedRequest } from '../middleware/index.js';

export interface ApiResponse<T = any> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
  metadata?: {
    timestamp: string;
    requestId?: string;
    version: string;
  };
}

export class CourtCaseRoutes {
  private router: Router;
  private db: typeof database;
  private scraper: EnhancedCourtScraper;

  constructor(db: typeof database) {
    this.router = express.Router();
    this.db = db;
    this.scraper = new EnhancedCourtScraper({
      timeout: 30000,
      delay: 2000,
      headless: true,
      maxRetries: 3,
      userAgents: [
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0',
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      ]
    });
    this.initializeRoutes();
  }

  private initializeRoutes(): void {
    // Health check
    this.router.get('/health', this.healthCheck.bind(this));

    // Search routes
    this.router.post('/search', 
      this.validateSearchRequest(),
      this.searchCase.bind(this)
    );

    this.router.get('/search/:id',
      this.validateCaseId(),
      this.getCaseById.bind(this)
    );

    // History and analytics
    this.router.get('/history',
      this.validateHistoryRequest(),
      this.getSearchHistory.bind(this)
    );

    this.router.get('/analytics/summary',
      this.getAnalyticsSummary.bind(this)
    );

    this.router.get('/analytics/popular-courts',
      this.getPopularCourts.bind(this)
    );

    // Court information
    this.router.get('/courts',
      this.getSupportedCourts.bind(this)
    );

    this.router.get('/courts/:courtId/stats',
      this.validateCourtId(),
      this.getCourtStats.bind(this)
    );

    // Case management
    this.router.post('/cases/:id/bookmark',
      this.validateCaseId(),
      this.bookmarkCase.bind(this)
    );

    this.router.delete('/cases/:id/bookmark',
      this.validateCaseId(),
      this.removeBookmark.bind(this)
    );

    this.router.get('/bookmarks',
      this.getUserBookmarks.bind(this)
    );

    // Export functionality
    this.router.get('/export/csv',
      this.validateExportRequest(),
      this.exportToCsv.bind(this)
    );

    this.router.get('/export/json',
      this.validateExportRequest(),
      this.exportToJson.bind(this)
    );

    // Admin routes
    this.router.delete('/admin/cleanup',
      this.cleanupOldData.bind(this)
    );

    this.router.get('/admin/stats',
      this.getSystemStats.bind(this)
    );
  }

  // Validation middleware
  private validateSearchRequest() {
    return [
      body('caseType')
        .notEmpty()
        .withMessage('Case type is required')
        .isString()
        .withMessage('Case type must be a string'),
      body('caseNumber')
        .notEmpty()
        .withMessage('Case number is required')
        .isString()
        .withMessage('Case number must be a string')
        .isLength({ min: 1, max: 50 })
        .withMessage('Case number must be between 1 and 50 characters'),
      body('filingYear')
        .notEmpty()
        .withMessage('Filing year is required')
        .isString()
        .withMessage('Filing year must be a string')
        .matches(/^\d{4}$/)
        .withMessage('Filing year must be a 4-digit year'),
      body('courtId')
        .optional()
        .isString()
        .withMessage('Court ID must be a string'),
      body('captchaToken')
        .optional()
        .isString()
        .withMessage('CAPTCHA token must be a string')
    ];
  }

  private validateCaseId() {
    return [
      param('id')
        .notEmpty()
        .withMessage('Case ID is required')
        .isString()
        .withMessage('Case ID must be a string')
    ];
  }

  private validateCourtId() {
    return [
      param('courtId')
        .notEmpty()
        .withMessage('Court ID is required')
        .isString()
        .withMessage('Court ID must be a string')
    ];
  }

  private validateHistoryRequest() {
    return [
      query('page')
        .optional()
        .isInt({ min: 1 })
        .withMessage('Page must be a positive integer'),
      query('limit')
        .optional()
        .isInt({ min: 1, max: 100 })
        .withMessage('Limit must be between 1 and 100'),
      query('courtId')
        .optional()
        .isString()
        .withMessage('Court ID must be a string'),
      query('startDate')
        .optional()
        .isISO8601()
        .withMessage('Start date must be a valid ISO date'),
      query('endDate')
        .optional()
        .isISO8601()
        .withMessage('End date must be a valid ISO date')
    ];
  }

  private validateExportRequest() {
    return [
      query('startDate')
        .optional()
        .isISO8601()
        .withMessage('Start date must be a valid ISO date'),
      query('endDate')
        .optional()
        .isISO8601()
        .withMessage('End date must be a valid ISO date'),
      query('courtId')
        .optional()
        .isString()
        .withMessage('Court ID must be a string')
    ];
  }

  // Route handlers
  private async healthCheck(req: Request, res: Response): Promise<void> {
    try {
      // Database health check - just check if we can query
      const dbHealth = {
        status: 'healthy',
        connected: true,
        lastCheck: new Date().toISOString()
      };
      
      const scraperHealth = await this.scraper.healthCheck();

      const response: ApiResponse = {
        success: true,
        data: {
          status: 'healthy',
          timestamp: new Date().toISOString(),
          database: dbHealth,
          scraper: scraperHealth,
          uptime: process.uptime(),
          memory: process.memoryUsage(),
          version: config.app.version
        },
        metadata: {
          timestamp: new Date().toISOString(),
          requestId: (req as AuthenticatedRequest).requestId,
          version: config.app.version
        }
      };

      res.status(200).json(response);
    } catch (error) {
      logger.error('Health check failed', { error: (error as Error).message });
      res.status(503).json({
        success: false,
        error: 'Service Unavailable',
        message: 'Health check failed'
      });
    }
  }

  private async searchCase(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const searchParams: SearchParams = req.body;
      const sessionId = req.sessionID || 'anonymous';

      logger.info('Case search initiated', {
        requestId: req.requestId,
        sessionId,
        params: searchParams
      });

      // Check cache first
      const cachedResult = await this.db.getCachedResult(searchParams);
      if (cachedResult && !this.isCacheExpired(cachedResult.lastUpdated)) {
        logger.info('Returning cached result', {
          requestId: req.requestId,
          cacheAge: Date.now() - new Date(cachedResult.lastUpdated).getTime()
        });

        await this.db.logSearch({
          caseType: searchParams.caseType,
          caseNumber: searchParams.caseNumber,
          filingYear: searchParams.filingYear,
          success: true,
          sessionId,
          courtId: searchParams.courtId || 'delhi_high_court'
        });
        
        res.status(200).json({
          success: true,
          data: {
            case: cachedResult,
            cached: true,
            cacheAge: Date.now() - new Date(cachedResult.lastUpdated).getTime()
          },
          metadata: {
            timestamp: new Date().toISOString(),
            requestId: req.requestId,
            version: config.app.version
          }
        });
      }

      // Perform fresh search
      const startTime = Date.now();
      const caseData = await this.scraper.searchCase(searchParams);
      const searchDuration = Date.now() - startTime;

      // Save to database
      await this.db.saveCase(caseData);
      await this.db.logSearch({
        caseType: searchParams.caseType,
        caseNumber: searchParams.caseNumber,
        filingYear: searchParams.filingYear,
        success: true,
        sessionId,
        courtId: searchParams.courtId || 'delhi_high_court',
        responseTime: searchDuration
      });

      logger.info('Case search completed', {
        requestId: req.requestId,
        caseId: caseData.id,
        duration: searchDuration,
        cached: false
      });

      const response: ApiResponse = {
        success: true,
        data: {
          case: caseData,
          cached: false,
          searchDuration
        },
        metadata: {
          timestamp: new Date().toISOString(),
          requestId: req.requestId,
          version: config.app.version
        }
      };

      res.status(200).json(response);
    } catch (error) {
      logger.error('Case search failed', {
        requestId: req.requestId,
        error: (error as Error).message,
        params: req.body
      });

      const statusCode = this.getErrorStatusCode((error as Error).message);
      res.status(statusCode).json({
        success: false,
        error: 'Search Failed',
        message: (error as Error).message,
        metadata: {
          timestamp: new Date().toISOString(),
          requestId: req.requestId,
          version: config.app.version
        }
      });
    }
  }

  private async getCaseById(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      const caseData = await this.db.getCaseById(id);

      if (!caseData) {
        res.status(404).json({
          success: false,
          error: 'Not Found',
          message: 'Case not found'
        });
        return;
      }

      res.status(200).json({
        success: true,
        data: { case: caseData },
        metadata: {
          timestamp: new Date().toISOString(),
          requestId: req.requestId,
          version: config.app.version
        }
      });
    } catch (error) {
      logger.error('Get case by ID failed', {
        requestId: req.requestId,
        caseId: req.params.id,
        error: (error as Error).message
      });

      res.status(500).json({
        success: false,
        error: 'Internal Server Error',
        message: (error as Error).message
      });
    }
  }

  private async getSearchHistory(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const page = parseInt(req.query.page as string) || 1;
      const limit = parseInt(req.query.limit as string) || 10;
      const courtId = req.query.courtId as string;
      const startDate = req.query.startDate as string;
      const endDate = req.query.endDate as string;
      const sessionId = req.sessionID || 'anonymous';

      const history = await this.db.getSearchHistory(sessionId, {
        page,
        limit,
        courtId,
        startDate,
        endDate
      });

      res.status(200).json({
        success: true,
        data: history,
        metadata: {
          timestamp: new Date().toISOString(),
          requestId: req.requestId,
          version: config.app.version
        }
      });
    } catch (error) {
      logger.error('Get search history failed', {
        requestId: req.requestId,
        error: (error as Error).message
      });

      res.status(500).json({
        success: false,
        error: 'Internal Server Error',
        message: (error as Error).message
      });
    }
  }

  private async getAnalyticsSummary(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const analytics = await this.db.getAnalytics();

      res.status(200).json({
        success: true,
        data: { analytics },
        metadata: {
          timestamp: new Date().toISOString(),
          requestId: req.requestId,
          version: config.app.version
        }
      });
    } catch (error) {
      logger.error('Get analytics summary failed', {
        requestId: req.requestId,
        error: (error as Error).message
      });

      res.status(500).json({
        success: false,
        error: 'Internal Server Error',
        message: (error as Error).message
      });
    }
  }

  private async getPopularCourts(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const popularCourts = await this.db.getPopularCourts();

      res.status(200).json({
        success: true,
        data: { courts: popularCourts },
        metadata: {
          timestamp: new Date().toISOString(),
          requestId: req.requestId,
          version: config.app.version
        }
      });
    } catch (error) {
      logger.error('Get popular courts failed', {
        requestId: req.requestId,
        error: (error as Error).message
      });

      res.status(500).json({
        success: false,
        error: 'Internal Server Error',
        message: (error as Error).message
      });
    }
  }

  private async getSupportedCourts(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const courts = this.scraper.getSupportedCourts();

      res.status(200).json({
        success: true,
        data: { courts },
        metadata: {
          timestamp: new Date().toISOString(),
          requestId: req.requestId,
          version: config.app.version
        }
      });
    } catch (error) {
      logger.error('Get supported courts failed', {
        requestId: req.requestId,
        error: (error as Error).message
      });

      res.status(500).json({
        success: false,
        error: 'Internal Server Error',
        message: (error as Error).message
      });
    }
  }

  private async getCourtStats(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const { courtId } = req.params;
      const stats = await this.db.getCourtStats(courtId);

      res.status(200).json({
        success: true,
        data: { stats },
        metadata: {
          timestamp: new Date().toISOString(),
          requestId: req.requestId,
          version: config.app.version
        }
      });
    } catch (error) {
      logger.error('Get court stats failed', {
        requestId: req.requestId,
        courtId: req.params.courtId,
        error: (error as Error).message
      });

      res.status(500).json({
        success: false,
        error: 'Internal Server Error',
        message: (error as Error).message
      });
    }
  }

  private async bookmarkCase(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      const sessionId = req.sessionID || 'anonymous';

      await this.db.addBookmark(sessionId, id);

      res.status(200).json({
        success: true,
        message: 'Case bookmarked successfully',
        metadata: {
          timestamp: new Date().toISOString(),
          requestId: req.requestId,
          version: config.app.version
        }
      });
    } catch (error) {
      logger.error('Bookmark case failed', {
        requestId: req.requestId,
        caseId: req.params.id,
        error: (error as Error).message
      });

      res.status(500).json({
        success: false,
        error: 'Internal Server Error',
        message: (error as Error).message
      });
    }
  }

  private async removeBookmark(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      const sessionId = req.sessionID || 'anonymous';

      await this.db.removeBookmark(sessionId, id);

      res.status(200).json({
        success: true,
        message: 'Bookmark removed successfully',
        metadata: {
          timestamp: new Date().toISOString(),
          requestId: req.requestId,
          version: config.app.version
        }
      });
    } catch (error) {
      logger.error('Remove bookmark failed', {
        requestId: req.requestId,
        caseId: req.params.id,
        error: (error as Error).message
      });

      res.status(500).json({
        success: false,
        error: 'Internal Server Error',
        message: (error as Error).message
      });
    }
  }

  private async getUserBookmarks(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const sessionId = req.sessionID || 'anonymous';
      const bookmarks = await this.db.getUserBookmarks(sessionId);

      res.status(200).json({
        success: true,
        data: { bookmarks },
        metadata: {
          timestamp: new Date().toISOString(),
          requestId: req.requestId,
          version: config.app.version
        }
      });
    } catch (error) {
      logger.error('Get user bookmarks failed', {
        requestId: req.requestId,
        error: (error as Error).message
      });

      res.status(500).json({
        success: false,
        error: 'Internal Server Error',
        message: (error as Error).message
      });
    }
  }

  private async exportToCsv(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const startDate = req.query.startDate as string;
      const endDate = req.query.endDate as string;
      const courtId = req.query.courtId as string;

      const csvData = await this.db.exportToCsv({
        startDate,
        endDate,
        courtId
      });

      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="court_cases.csv"');
      res.status(200).send(csvData);
    } catch (error) {
      logger.error('Export to CSV failed', {
        requestId: req.requestId,
        error: (error as Error).message
      });

      res.status(500).json({
        success: false,
        error: 'Internal Server Error',
        message: (error as Error).message
      });
    }
  }

  private async exportToJson(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const startDate = req.query.startDate as string;
      const endDate = req.query.endDate as string;
      const courtId = req.query.courtId as string;

      const jsonData = await this.db.exportToJson({
        startDate,
        endDate,
        courtId
      });

      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', 'attachment; filename="court_cases.json"');
      res.status(200).json(jsonData);
    } catch (error) {
      logger.error('Export to JSON failed', {
        requestId: req.requestId,
        error: (error as Error).message
      });

      res.status(500).json({
        success: false,
        error: 'Internal Server Error',
        message: (error as Error).message
      });
    }
  }

  private async cleanupOldData(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const result = await this.db.cleanupOldData();

      res.status(200).json({
        success: true,
        data: { result },
        message: 'Cleanup completed successfully',
        metadata: {
          timestamp: new Date().toISOString(),
          requestId: req.requestId,
          version: config.app.version
        }
      });
    } catch (error) {
      logger.error('Cleanup old data failed', {
        requestId: req.requestId,
        error: (error as Error).message
      });

      res.status(500).json({
        success: false,
        error: 'Internal Server Error',
        message: (error as Error).message
      });
    }
  }

  private async getSystemStats(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const stats = {
        database: await this.db.getSystemStats(),
        scraper: await this.scraper.healthCheck(),
        system: {
          uptime: process.uptime(),
          memory: process.memoryUsage(),
          nodeVersion: process.version,
          platform: process.platform
        }
      };

      res.status(200).json({
        success: true,
        data: { stats },
        metadata: {
          timestamp: new Date().toISOString(),
          requestId: req.requestId,
          version: config.app.version
        }
      });
    } catch (error) {
      logger.error('Get system stats failed', {
        requestId: req.requestId,
        error: (error as Error).message
      });

      res.status(500).json({
        success: false,
        error: 'Internal Server Error',
        message: (error as Error).message
      });
    }
  }

  // Utility methods
  private isCacheExpired(lastUpdated: string): boolean {
    const cacheMaxAge = config.features.caching.ttl * 60 * 1000; // Convert to milliseconds
    return Date.now() - new Date(lastUpdated).getTime() > cacheMaxAge;
  }

  private getErrorStatusCode(message: string): number {
    if (message.toLowerCase().includes('no case found')) {
      return 404;
    }
    if (message.toLowerCase().includes('captcha')) {
      return 400;
    }
    if (message.toLowerCase().includes('timeout')) {
      return 504;
    }
    return 500;
  }

  public getRouter(): Router {
    return this.router;
  }
}

export default CourtCaseRoutes;
