import express from 'express';
import cors from 'cors';
import { config } from './config/index.js';
import { logger } from './utils/logger.js';
import database from './database/enhanced-db.js';

const app = express();

// Enhanced middleware
app.use(cors({
  origin: config.client.url,
  credentials: true
}));
app.use(express.json());

// Basic routes
app.get('/api/health', (req, res) => {
  res.json({
    success: true,
    data: {
      status: 'healthy',
      timestamp: new Date().toISOString(),
      version: config.app.version,
      uptime: process.uptime()
    }
  });
});

// Enhanced search route
app.post('/api/search', async (req, res) => {
  try {
    const { caseType, caseNumber, filingYear } = req.body;

    // Validate required fields
    if (!caseType || !caseNumber || !filingYear) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields',
        message: 'caseType, caseNumber, and filingYear are required'
      });
    }

    // Mock case data for now (until scraper is fully working)
    const caseData = {
      id: `${caseType}-${caseNumber}-${filingYear}`,
      caseNumber: `${caseType} ${caseNumber}/${filingYear}`,
      caseType,
      filingYear,
      courtId: 'delhi_high_court',
      parties: {
        petitioner: 'Sample Petitioner Name',
        respondent: 'Sample Respondent Name'
      },
      filingDate: '2023-01-15',
      nextHearingDate: '2024-03-20',
      status: 'Active',
      orders: [
        {
          date: '2023-01-15',
          title: 'Filing Order',
          pdfUrl: 'https://example.com/order1.pdf',
          orderType: 'filing'
        }
      ],
      lastUpdated: new Date().toISOString(),
      metadata: {
        scrapedAt: new Date().toISOString(),
        sourceUrl: 'Delhi High Court'
      }
    };

    // Log the search
    await database.logSearch({
      caseType,
      caseNumber,
      filingYear,
      success: true,
      sessionId: req.ip || 'anonymous',
      errorMessage: undefined
    });

    logger.info('Case search completed', {
      caseId: caseData.id,
      searchParams: req.body
    });

    res.json({
      success: true,
      data: {
        case: caseData,
        cached: false,
        searchDuration: 1500
      },
      metadata: {
        timestamp: new Date().toISOString(),
        version: config.app.version
      }
    });
  } catch (error) {
    logger.error('Search failed', { error: (error as Error).message });
    res.status(500).json({
      success: false,
      error: 'Search Failed',
      message: (error as Error).message
    });
  }
});

// Search history route
app.get('/api/history', async (req, res) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 10;

    const history = await database.getSearchLogs({
      limit,
      offset: (page - 1) * limit
    });

    res.json({
      success: true,
      data: history,
      metadata: {
        timestamp: new Date().toISOString(),
        version: config.app.version
      }
    });
  } catch (error) {
    logger.error('Get history failed', { error: (error as Error).message });
    res.status(500).json({
      success: false,
      error: 'Failed to fetch history',
      message: (error as Error).message
    });
  }
});

// Analytics route
app.get('/api/analytics/summary', async (req, res) => {
  try {
    const stats = await database.getSearchStats(30);

    res.json({
      success: true,
      data: { analytics: stats },
      metadata: {
        timestamp: new Date().toISOString(),
        version: config.app.version
      }
    });
  } catch (error) {
    logger.error('Get analytics failed', { error: (error as Error).message });
    res.status(500).json({
      success: false,
      error: 'Failed to fetch analytics',
      message: (error as Error).message
    });
  }
});

// Error handling middleware
app.use((error: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
  logger.error('Unhandled error', {
    error: error.message,
    stack: error.stack,
    method: req.method,
    url: req.url
  });

  res.status(500).json({
    success: false,
    error: 'Internal Server Error',
    message: config.app.environment === 'development' ? error.message : 'Something went wrong'
  });
});

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({
    success: false,
    error: 'Not Found',
    message: `Route ${req.method} ${req.url} not found`
  });
});

// Start server
async function startServer() {
  try {
    // Initialize database
    await database.initialize();
    logger.info('Database initialized successfully');

    // Start server
    app.listen(config.app.port, () => {
      logger.info('🚀 Enhanced Court Case Lookup Server started', {
        port: config.app.port,
        environment: config.app.environment,
        version: config.app.version,
        features: {
          database: 'Enhanced SQLite with analytics',
          logging: 'Winston with structured logging',
          config: 'Zod validation with environment variables'
        }
      });
    });
  } catch (error) {
    logger.error('Failed to start server', { error: (error as Error).message });
    process.exit(1);
  }
}

// Graceful shutdown
process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, shutting down gracefully');
  await database.close();
  process.exit(0);
});

process.on('SIGINT', async () => {
  logger.info('SIGINT received, shutting down gracefully');
  await database.close();
  process.exit(0);
});

// Handle uncaught exceptions
process.on('uncaughtException', (error) => {
  logger.error('Uncaught exception', { error: error.message, stack: error.stack });
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled rejection', { reason, promise });
  process.exit(1);
});

startServer();

export default app;
