import express, { Request, Response, NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import jwt from 'jsonwebtoken';
import { validationResult, ValidationChain } from 'express-validator';
import { createHash, randomBytes } from 'crypto';
import { logger, Logger } from '../utils/logger.js';
import { config } from '../config/index.js';

export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    email: string;
    role: string;
    permissions: string[];
  };
  requestId?: string;
  startTime?: number;
  sessionID?: string;
}

export interface RateLimitConfig {
  windowMs: number;
  max: number;
  message: string;
  standardHeaders: boolean;
  legacyHeaders: boolean;
}

export class SecurityMiddleware {
  private logger: Logger;

  constructor(logger: Logger) {
    this.logger = logger;
  }

  // Basic security headers
  securityHeaders() {
    return helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
          fontSrc: ["'self'", "https://fonts.gstatic.com"],
          imgSrc: ["'self'", "data:", "https:"],
          scriptSrc: ["'self'"],
          connectSrc: ["'self'", config.client.url],
          frameSrc: ["'none'"],
          objectSrc: ["'none'"],
          upgradeInsecureRequests: [],
        },
      },
      crossOriginEmbedderPolicy: false,
      hsts: {
        maxAge: 31536000,
        includeSubDomains: true,
        preload: true
      }
    });
  }

  // CORS configuration
  corsConfig() {
    return cors({
      origin: (origin, callback) => {
        const allowedOrigins = [
          config.client.url,
          'http://localhost:5173',
          'http://localhost:3000',
          'http://127.0.0.1:5173'
        ];

        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
        } else {
          this.logger.security('CORS blocked request', 'unknown', 'unknown', { origin });
          callback(new Error('Not allowed by CORS'));
        }
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
      allowedHeaders: [
        'Origin',
        'X-Requested-With',
        'Content-Type',
        'Accept',
        'Authorization',
        'X-API-Key',
        'X-Request-ID'
      ]
    });
  }

  // Rate limiting
  createRateLimit(options: Partial<RateLimitConfig> = {}) {
    const defaultConfig: RateLimitConfig = {
      windowMs: 15 * 60 * 1000, // 15 minutes
      max: 100, // Limit each IP to 100 requests per windowMs
      message: 'Too many requests from this IP, please try again later.',
      standardHeaders: true,
      legacyHeaders: false,
    };

    const finalConfig = { ...defaultConfig, ...options };

    return rateLimit({
      ...finalConfig,
      handler: (req, res) => {
        this.logger.security('Rate limit exceeded', req.ip || 'unknown', req.get('User-Agent'), {
          path: req.path
        });
        
        res.status(429).json({
          error: 'Too Many Requests',
          message: finalConfig.message,
          retryAfter: Math.round(finalConfig.windowMs / 1000)
        });
      },
      skip: (req) => {
        // Skip rate limiting for health checks
        return req.path === '/health' || req.path === '/api/health';
      }
    });
  }

  // API key authentication
  apiKeyAuth() {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      const apiKey = req.header('X-API-Key') || req.query.apiKey as string;

      if (!apiKey) {
        this.logger.security('Missing API key', req.ip || 'unknown', req.get('User-Agent'), {
          path: req.path
        });
        return res.status(401).json({
          error: 'Unauthorized',
          message: 'API key is required'
        });
      }

      // Validate API key (in production, store hashed keys in database)
      const hashedKey = createHash('sha256').update(apiKey).digest('hex');
      const validKeys: string[] = config.security.apiKeys || [];

      if (!validKeys.includes(hashedKey)) {
        this.logger.security('Invalid API key', req.ip || 'unknown', req.get('User-Agent'), {
          path: req.path,
          keyHash: hashedKey.substring(0, 8) + '...'
        });
        return res.status(401).json({
          error: 'Unauthorized',
          message: 'Invalid API key'
        });
      }

      next();
    };
  }

  // JWT authentication
  jwtAuth() {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      const token = this.extractToken(req);

      if (!token) {
        return res.status(401).json({
          error: 'Unauthorized',
          message: 'Access token is required'
        });
      }

      try {
        const decoded = jwt.verify(token, config.security.jwtSecret) as any;
        req.user = {
          id: decoded.id,
          email: decoded.email,
          role: decoded.role || 'user',
          permissions: decoded.permissions || []
        };

        this.logger.info('User authenticated', {
          userId: req.user.id,
          email: req.user.email,
          path: req.path
        });

        next();
      } catch (error) {
        this.logger.security('JWT verification failed', req.ip || 'unknown', req.get('User-Agent'), {
          error: (error as Error).message,
          path: req.path
        });

        return res.status(401).json({
          error: 'Unauthorized',
          message: 'Invalid or expired token'
        });
      }
    };
  }

  private extractToken(req: Request): string | null {
    const authHeader = req.header('Authorization');
    if (authHeader && authHeader.startsWith('Bearer ')) {
      return authHeader.substring(7);
    }

    // Check for token in cookies
    if (req.cookies && req.cookies.token) {
      return req.cookies.token;
    }

    return null;
  }

  // Role-based access control
  requireRole(...roles: string[]) {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      if (!req.user) {
        return res.status(401).json({
          error: 'Unauthorized',
          message: 'Authentication required'
        });
      }

      if (!roles.includes(req.user.role)) {
        this.logger.security('Access denied - insufficient role', req.ip || 'unknown', req.get('User-Agent'), {
          userId: req.user.id,
          userRole: req.user.role,
          requiredRoles: roles,
          path: req.path
        });

        return res.status(403).json({
          error: 'Forbidden',
          message: 'Insufficient permissions'
        });
      }

      next();
    };
  }

  // Permission-based access control
  requirePermission(...permissions: string[]) {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      if (!req.user) {
        return res.status(401).json({
          error: 'Unauthorized',
          message: 'Authentication required'
        });
      }

      const hasPermission = permissions.some(permission => 
        req.user!.permissions.includes(permission)
      );

      if (!hasPermission) {
        this.logger.security('Access denied - insufficient permissions', req.ip || 'unknown', req.get('User-Agent'), {
          userId: req.user.id,
          userPermissions: req.user.permissions,
          requiredPermissions: permissions,
          path: req.path
        });

        return res.status(403).json({
          error: 'Forbidden',
          message: 'Insufficient permissions'
        });
      }

      next();
    };
  }
}

export class RequestMiddleware {
  private logger: Logger;

  constructor(logger: Logger) {
    this.logger = logger;
  }

  // Request ID middleware
  requestId() {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      req.requestId = randomBytes(16).toString('hex');
      res.setHeader('X-Request-ID', req.requestId);
      next();
    };
  }

  // Request timing middleware
  requestTiming() {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      req.startTime = Date.now();
      
      res.on('finish', () => {
        const duration = Date.now() - req.startTime!;
        
        this.logger.performance('Request completed', duration, {
          requestId: req.requestId,
          method: req.method,
          url: req.url,
          statusCode: res.statusCode,
          contentLength: res.get('Content-Length'),
          userAgent: req.get('User-Agent'),
          ip: req.ip
        });
      });

      next();
    };
  }

  // Compression middleware
  compression() {
    return compression({
      filter: (req, res) => {
        if (req.headers['x-no-compression']) {
          return false;
        }
        return compression.filter(req, res);
      },
      level: 6,
      threshold: 1024
    });
  }

  // Body parsing with size limits
  bodyParser() {
    return [
      express.json({ 
        limit: '10mb',
        verify: (req, res, buf) => {
          // Store raw body for webhook verification
          (req as any).rawBody = buf;
        }
      }),
      express.urlencoded({ 
        extended: true, 
        limit: '10mb' 
      })
    ];
  }
}

export class ValidationMiddleware {
  private logger: Logger;

  constructor(logger: Logger) {
    this.logger = logger;
  }

  // Validation error handler
  handleValidationErrors() {
    return (req: Request, res: Response, next: NextFunction) => {
      const errors = validationResult(req);
      
      if (!errors.isEmpty()) {
        this.logger.warn('Validation errors', {
          path: req.path,
          errors: errors.array(),
          body: req.body
        });

        return res.status(400).json({
          error: 'Validation Error',
          message: 'Invalid input data',
          details: errors.array().map(error => ({
            field: error.type === 'field' ? error.path : 'unknown',
            message: error.msg,
            value: error.type === 'field' ? error.value : undefined
          }))
        });
      }

      next();
    };
  }

  // Custom validation wrapper
  validate(validations: ValidationChain[]) {
    return [
      ...validations,
      this.handleValidationErrors()
    ];
  }
}

export class ErrorMiddleware {
  private logger: Logger;

  constructor(logger: Logger) {
    this.logger = logger;
  }

  // 404 handler
  notFound() {
    return (req: Request, res: Response) => {
      this.logger.warn('Route not found', {
        method: req.method,
        url: req.url,
        ip: req.ip,
        userAgent: req.get('User-Agent')
      });

      res.status(404).json({
        error: 'Not Found',
        message: `Route ${req.method} ${req.url} not found`,
        timestamp: new Date().toISOString()
      });
    };
  }

  // Global error handler
  errorHandler() {
    return (error: Error, req: Request, res: Response, next: NextFunction) => {
      this.logger.error('Unhandled error', {
        error: error.message,
        stack: error.stack,
        method: req.method,
        url: req.url,
        ip: req.ip,
        userAgent: req.get('User-Agent'),
        requestId: (req as AuthenticatedRequest).requestId
      });

      // Don't leak error details in production
      const isDevelopment = config.app.environment === 'development';
      
      res.status(500).json({
        error: 'Internal Server Error',
        message: isDevelopment ? error.message : 'Something went wrong',
        stack: isDevelopment ? error.stack : undefined,
        requestId: (req as AuthenticatedRequest).requestId,
        timestamp: new Date().toISOString()
      });
    };
  }
}

// Utility function to create all middleware instances
export function createMiddleware(logger: Logger) {
  const security = new SecurityMiddleware(logger);
  const request = new RequestMiddleware(logger);
  const validation = new ValidationMiddleware(logger);
  const error = new ErrorMiddleware(logger);

  return {
    security,
    request,
    validation,
    error
  };
}

export default createMiddleware;
