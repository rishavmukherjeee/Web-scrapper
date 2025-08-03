import { z } from 'zod';
import dotenv from 'dotenv';

// Load environment variables
dotenv.config();

// Environment validation schema
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3001),
  HOST: z.string().default('localhost'),
  
  // Database
  DATABASE_TYPE: z.enum(['sqlite', 'postgresql', 'mongodb']).default('sqlite'),
  DATABASE_PATH: z.string().default('./data/court_cases.db'),
  
  // Security
  JWT_SECRET: z.string().min(32).default('your-super-secret-jwt-key-change-this-in-production'),
  JWT_EXPIRES_IN: z.string().default('24h'),
  
  // Rate Limiting
  RATE_LIMIT_POINTS: z.coerce.number().default(20),
  RATE_LIMIT_DURATION: z.coerce.number().default(60),
  
  // CORS
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  
  // Scraping
  SCRAPING_TIMEOUT: z.coerce.number().default(45000),
  SCRAPING_DELAY: z.coerce.number().default(3000),
  HEADLESS_BROWSER: z.coerce.boolean().default(true),
  
  // Optional features
  AI_FEATURES_ENABLED: z.coerce.boolean().default(false),
  OPENAI_API_KEY: z.string().optional(),
  
  // Monitoring
  SENTRY_DSN: z.string().optional(),
  ANALYTICS_ENABLED: z.coerce.boolean().default(true),
  
  // Logging
  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug']).default('info'),
  LOG_FILE: z.string().default('./logs/app.log'),
});

// Parse environment variables
const env = envSchema.parse(process.env);

// Create structured configuration
export const config = {
  app: {
    environment: env.NODE_ENV,
    name: 'Court Case Lookup Pro',
    version: '2.0.0',
    port: env.PORT,
    host: env.HOST
  },
  client: {
    url: env.CORS_ORIGIN,
    apiTimeout: 30000
  },
  security: {
    jwtSecret: env.JWT_SECRET,
    jwtExpiresIn: env.JWT_EXPIRES_IN,
    apiKeys: [], // Add your API keys here
    corsOrigins: [env.CORS_ORIGIN, 'http://localhost:3000', 'http://127.0.0.1:5173'],
    rateLimitWindowMs: env.RATE_LIMIT_DURATION * 1000,
    rateLimitMax: env.RATE_LIMIT_POINTS
  },
  database: {
    type: env.DATABASE_TYPE,
    path: env.DATABASE_PATH
  },
  scraping: {
    timeout: env.SCRAPING_TIMEOUT,
    delay: env.SCRAPING_DELAY,
    headless: env.HEADLESS_BROWSER
  },
  features: {
    ai: env.AI_FEATURES_ENABLED,
    analytics: env.ANALYTICS_ENABLED,
    caching: {
      enabled: true,
      ttl: 30 // minutes
    }
  },
  logging: {
    level: env.LOG_LEVEL,
    file: env.LOG_FILE
  },
  monitoring: {
    sentryDsn: env.SENTRY_DSN
  },
  ai: {
    openaiApiKey: env.OPENAI_API_KEY
  }
};

// Type-safe configuration object
export type Config = typeof config;

// Development-specific settings
export const isDevelopment = config.app.environment === 'development';
export const isProduction = config.app.environment === 'production';
export const isTest = config.app.environment === 'test';

// Feature flags
export const features = {
  aiEnabled: config.features.ai,
  analyticsEnabled: config.features.analytics,
  monitoringEnabled: !!config.monitoring.sentryDsn,
} as const;

// Database configuration
export const dbConfig = {
  type: config.database.type,
  path: config.database.path,
  options: {
    enableWAL: true,
    busyTimeout: 30000,
    maxConnections: 10,
  },
} as const;

// Server configuration
export const serverConfig = {
  port: config.app.port,
  host: config.app.host,
  cors: {
    origin: config.security.corsOrigins,
    credentials: true,
  },
  rateLimit: {
    points: config.security.rateLimitMax,
    duration: config.security.rateLimitWindowMs,
  },
} as const;

// Scraping configuration
export const scrapingConfig = {
  timeout: config.scraping.timeout,
  delay: config.scraping.delay,
  headless: config.scraping.headless,
  maxRetries: 3,
  userAgents: [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  ],
} as const;

// Export default configuration
export default config;
