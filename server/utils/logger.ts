import winston from 'winston';
import path from 'path';
import fs from 'fs';

// Ensure logs directory exists
const logsDir = path.join(process.cwd(), 'logs');
if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}

// Custom log format
const logFormat = winston.format.combine(
  winston.format.timestamp({
    format: 'YYYY-MM-DD HH:mm:ss'
  }),
  winston.format.errors({ stack: true }),
  winston.format.json(),
  winston.format.prettyPrint()
);

// Console format for development
const consoleFormat = winston.format.combine(
  winston.format.colorize(),
  winston.format.timestamp({
    format: 'HH:mm:ss'
  }),
  winston.format.printf(({ timestamp, level, message, ...meta }) => {
    const metaStr = Object.keys(meta).length ? JSON.stringify(meta, null, 2) : '';
    return `${timestamp} [${level}]: ${message} ${metaStr}`;
  })
);

// Create logger instance
const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: logFormat,
  defaultMeta: { 
    service: 'court-lookup-api',
    version: process.env.npm_package_version || '2.0.0'
  },
  transports: [
    // File transport for all logs
    new winston.transports.File({
      filename: path.join(logsDir, 'error.log'),
      level: 'error',
      maxsize: 10 * 1024 * 1024, // 10MB
      maxFiles: 5,
      tailable: true
    }),
    // File transport for combined logs
    new winston.transports.File({
      filename: path.join(logsDir, 'combined.log'),
      maxsize: 10 * 1024 * 1024, // 10MB
      maxFiles: 5,
      tailable: true
    }),
  ],
});

// Add console transport for development
if (process.env.NODE_ENV !== 'production') {
  logger.add(new winston.transports.Console({
    format: consoleFormat
  }));
}

// Enhanced logging methods
export const log = {
  error: (message: string, meta?: any) => logger.error(message, meta),
  warn: (message: string, meta?: any) => logger.warn(message, meta),
  info: (message: string, meta?: any) => logger.info(message, meta),
  debug: (message: string, meta?: any) => logger.debug(message, meta),
  
  // Specialized logging methods
  apiRequest: (method: string, url: string, statusCode: number, responseTime: number, meta?: any) => {
    logger.info('API Request', {
      type: 'api_request',
      method,
      url,
      statusCode,
      responseTime,
      ...meta
    });
  },
  
  caseSearch: (searchParams: any, success: boolean, responseTime: number, meta?: any) => {
    logger.info('Case Search', {
      type: 'case_search',
      searchParams,
      success,
      responseTime,
      ...meta
    });
  },
  
  scrapingAttempt: (court: string, params: any, success: boolean, meta?: any) => {
    logger.info('Scraping Attempt', {
      type: 'scraping',
      court,
      params,
      success,
      ...meta
    });
  },
  
  security: (event: string, ip: string, userAgent?: string, meta?: any) => {
    logger.warn('Security Event', {
      type: 'security',
      event,
      ip,
      userAgent,
      ...meta
    });
  },
  
  performance: (operation: string, duration: number, meta?: any) => {
    logger.debug('Performance Metric', {
      type: 'performance',
      operation,
      duration,
      ...meta
    });
  }
};

// Export the logger instance for direct use
export { logger };
export type Logger = typeof log;
export default log;
