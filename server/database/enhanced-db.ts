import sqlite3 from 'sqlite3';
import { promisify } from 'util';
import path from 'path';
import fs from 'fs';

// Enhanced database interface
export interface DatabaseConfig {
  path: string;
  enableWAL?: boolean;
  busyTimeout?: number;
  maxConnections?: number;
}

export interface SearchLogEntry {
  id?: number;
  caseType: string;
  caseNumber: string;
  filingYear: string;
  searchTimestamp?: Date;
  success: boolean;
  rawResponse?: string;
  parsedData?: string;
  errorMessage?: string;
  ipAddress?: string;
  userAgent?: string;
  responseTime?: number;
  courtId?: string;
  userId?: string;
  sessionId?: string;
}

export interface CaseData {
  id: string;
  caseNumber: string;
  caseType: string;
  filingYear: string;
  courtId: string;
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
    orderType?: string;
  }>;
  lastUpdated: string;
  metadata?: Record<string, any>;
}

class EnhancedDatabase {
  private db: sqlite3.Database | null = null;
  private config: DatabaseConfig;
  private isInitialized = false;

  constructor(config: DatabaseConfig) {
    this.config = config;
  }

  async initialize(): Promise<void> {
    if (this.isInitialized) return;

    // Ensure data directory exists
    const dataDir = path.dirname(this.config.path);
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }

    return new Promise((resolve, reject) => {
      this.db = new sqlite3.Database(this.config.path, (err) => {
        if (err) {
          reject(err);
          return;
        }

        // Configure database
        if (this.config.enableWAL) {
          this.db!.run('PRAGMA journal_mode=WAL');
        }
        
        if (this.config.busyTimeout) {
          this.db!.run(`PRAGMA busy_timeout=${this.config.busyTimeout}`);
        }

        // Enable foreign keys
        this.db!.run('PRAGMA foreign_keys=ON');

        this.initializeSchema()
          .then(() => {
            this.isInitialized = true;
            resolve();
          })
          .catch(reject);
      });
    });
  }

  private async initializeSchema(): Promise<void> {
    const schemas = [
      // Enhanced search logs table
      `CREATE TABLE IF NOT EXISTS search_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        case_type TEXT NOT NULL,
        case_number TEXT NOT NULL,
        filing_year TEXT NOT NULL,
        court_id TEXT DEFAULT 'delhi_high_court',
        search_timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
        success BOOLEAN NOT NULL,
        raw_response TEXT,
        parsed_data TEXT,
        error_message TEXT,
        ip_address TEXT,
        user_agent TEXT,
        response_time INTEGER,
        user_id TEXT,
        session_id TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,

      // Case cache table for faster lookups
      `CREATE TABLE IF NOT EXISTS case_cache (
        id TEXT PRIMARY KEY,
        case_number TEXT NOT NULL,
        case_type TEXT NOT NULL,
        filing_year TEXT NOT NULL,
        court_id TEXT NOT NULL,
        case_data TEXT NOT NULL,
        cached_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        expires_at DATETIME NOT NULL,
        hit_count INTEGER DEFAULT 0,
        last_accessed DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,

      // User sessions table
      `CREATE TABLE IF NOT EXISTS user_sessions (
        id TEXT PRIMARY KEY,
        ip_address TEXT NOT NULL,
        user_agent TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        last_activity DATETIME DEFAULT CURRENT_TIMESTAMP,
        search_count INTEGER DEFAULT 0,
        is_active BOOLEAN DEFAULT 1
      )`,

      // API metrics table
      `CREATE TABLE IF NOT EXISTS api_metrics (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        endpoint TEXT NOT NULL,
        method TEXT NOT NULL,
        status_code INTEGER NOT NULL,
        response_time INTEGER NOT NULL,
        ip_address TEXT,
        user_agent TEXT,
        error_message TEXT,
        timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,

      // Court configurations table
      `CREATE TABLE IF NOT EXISTS court_configs (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        base_url TEXT NOT NULL,
        is_active BOOLEAN DEFAULT 1,
        scraping_config TEXT,
        last_updated DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,

      // Bookmarks table
      `CREATE TABLE IF NOT EXISTS bookmarks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        case_id TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(session_id, case_id)
      )`
    ];

    for (const schema of schemas) {
      await this.run(schema);
    }

    // Create indexes for better performance
    const indexes = [
      'CREATE INDEX IF NOT EXISTS idx_search_logs_timestamp ON search_logs(search_timestamp)',
      'CREATE INDEX IF NOT EXISTS idx_search_logs_success ON search_logs(success)',
      'CREATE INDEX IF NOT EXISTS idx_search_logs_court ON search_logs(court_id)',
      'CREATE INDEX IF NOT EXISTS idx_case_cache_expires ON case_cache(expires_at)',
      'CREATE INDEX IF NOT EXISTS idx_case_cache_court ON case_cache(court_id)',
      'CREATE INDEX IF NOT EXISTS idx_sessions_ip ON user_sessions(ip_address)',
      'CREATE INDEX IF NOT EXISTS idx_metrics_endpoint ON api_metrics(endpoint)',
      'CREATE INDEX IF NOT EXISTS idx_metrics_timestamp ON api_metrics(timestamp)'
    ];

    for (const index of indexes) {
      await this.run(index);
    }
  }

  private run(sql: string, params: any[] = []): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.db) {
        reject(new Error('Database not initialized'));
        return;
      }

      this.db.run(sql, params, function(err) {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  private get<T = any>(sql: string, params: any[] = []): Promise<T | undefined> {
    return new Promise((resolve, reject) => {
      if (!this.db) {
        reject(new Error('Database not initialized'));
        return;
      }

      this.db.get(sql, params, (err, row) => {
        if (err) reject(err);
        else resolve(row as T);
      });
    });
  }

  private all<T = any>(sql: string, params: any[] = []): Promise<T[]> {
    return new Promise((resolve, reject) => {
      if (!this.db) {
        reject(new Error('Database not initialized'));
        return;
      }

      this.db.all(sql, params, (err, rows) => {
        if (err) reject(err);
        else resolve(rows as T[]);
      });
    });
  }

  // Enhanced search log methods
  async logSearch(entry: SearchLogEntry): Promise<number> {
    const sql = `
      INSERT INTO search_logs 
      (case_type, case_number, filing_year, court_id, success, raw_response, 
       parsed_data, error_message, ip_address, user_agent, response_time, 
       user_id, session_id) 
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    
    const params = [
      entry.caseType,
      entry.caseNumber,
      entry.filingYear,
      entry.courtId || 'delhi_high_court',
      entry.success,
      entry.rawResponse,
      entry.parsedData,
      entry.errorMessage,
      entry.ipAddress,
      entry.userAgent,
      entry.responseTime,
      entry.userId,
      entry.sessionId
    ];

    return new Promise((resolve, reject) => {
      if (!this.db) {
        reject(new Error('Database not initialized'));
        return;
      }

      this.db.run(sql, params, function(err) {
        if (err) reject(err);
        else resolve(this.lastID);
      });
    });
  }

  async getSearchLogs(options: {
    limit?: number;
    offset?: number;
    courtId?: string;
    success?: boolean;
    fromDate?: Date;
    toDate?: Date;
  } = {}): Promise<SearchLogEntry[]> {
    let sql = 'SELECT * FROM search_logs WHERE 1=1';
    const params: any[] = [];

    if (options.courtId) {
      sql += ' AND court_id = ?';
      params.push(options.courtId);
    }

    if (typeof options.success === 'boolean') {
      sql += ' AND success = ?';
      params.push(options.success);
    }

    if (options.fromDate) {
      sql += ' AND search_timestamp >= ?';
      params.push(options.fromDate.toISOString());
    }

    if (options.toDate) {
      sql += ' AND search_timestamp <= ?';
      params.push(options.toDate.toISOString());
    }

    sql += ' ORDER BY search_timestamp DESC';

    if (options.limit) {
      sql += ' LIMIT ?';
      params.push(options.limit);
    }

    if (options.offset) {
      sql += ' OFFSET ?';
      params.push(options.offset);
    }

    return this.all<SearchLogEntry>(sql, params);
  }

  // Cache management methods
  async getCachedCase(caseId: string): Promise<CaseData | null> {
    const sql = `
      SELECT case_data, expires_at 
      FROM case_cache 
      WHERE id = ? AND expires_at > CURRENT_TIMESTAMP
    `;
    
    const result = await this.get<{ case_data: string; expires_at: string }>(sql, [caseId]);
    
    if (result) {
      // Update hit count and last accessed
      await this.run(
        'UPDATE case_cache SET hit_count = hit_count + 1, last_accessed = CURRENT_TIMESTAMP WHERE id = ?',
        [caseId]
      );
      
      try {
        return JSON.parse(result.case_data);
      } catch {
        return null;
      }
    }
    
    return null;
  }

  async setCachedCase(caseId: string, caseData: CaseData, ttlHours: number = 24): Promise<void> {
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + ttlHours);

    const sql = `
      INSERT OR REPLACE INTO case_cache 
      (id, case_number, case_type, filing_year, court_id, case_data, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `;

    await this.run(sql, [
      caseId,
      caseData.caseNumber,
      caseData.caseType,
      caseData.filingYear,
      caseData.courtId,
      JSON.stringify(caseData),
      expiresAt.toISOString()
    ]);
  }

  // Analytics methods
  async getSearchStats(days: number = 30): Promise<{
    totalSearches: number;
    successfulSearches: number;
    failedSearches: number;
    averageResponseTime: number;
    popularCaseTypes: Array<{ caseType: string; count: number }>;
  }> {
    const fromDate = new Date();
    fromDate.setDate(fromDate.getDate() - days);

    const [stats, caseTypes] = await Promise.all([
      this.get<{
        total: number;
        successful: number;
        failed: number;
        avgResponseTime: number;
      }>(`
        SELECT 
          COUNT(*) as total,
          SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END) as successful,
          SUM(CASE WHEN success = 0 THEN 1 ELSE 0 END) as failed,
          AVG(response_time) as avgResponseTime
        FROM search_logs 
        WHERE search_timestamp >= ?
      `, [fromDate.toISOString()]),
      
      this.all<{ caseType: string; count: number }>(`
        SELECT case_type as caseType, COUNT(*) as count
        FROM search_logs 
        WHERE search_timestamp >= ?
        GROUP BY case_type
        ORDER BY count DESC
        LIMIT 10
      `, [fromDate.toISOString()])
    ]);

    return {
      totalSearches: stats?.total || 0,
      successfulSearches: stats?.successful || 0,
      failedSearches: stats?.failed || 0,
      averageResponseTime: stats?.avgResponseTime || 0,
      popularCaseTypes: caseTypes || []
    };
  }

  // Cleanup methods
  async cleanupExpiredCache(): Promise<number> {
    const result = await this.run(
      'DELETE FROM case_cache WHERE expires_at <= CURRENT_TIMESTAMP'
    );
    return result as any; // SQLite returns changes count
  }

  async cleanupOldLogs(days: number = 90): Promise<number> {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - days);

    const result = await this.run(
      'DELETE FROM search_logs WHERE search_timestamp < ?',
      [cutoffDate.toISOString()]
    );
    return result as any;
  }

  async close(): Promise<void> {
    return new Promise((resolve) => {
      if (this.db) {
        this.db.close((err) => {
          if (err) console.error('Error closing database:', err);
          resolve();
        });
      } else {
        resolve();
      }
    });
  }

  // Additional methods needed by routes
  async getCachedResult(searchParams: any): Promise<CaseData | null> {
    const cacheKey = `${searchParams.caseType}_${searchParams.caseNumber}_${searchParams.filingYear}`;
    return this.getCachedCase(cacheKey);
  }

  async saveCase(caseData: CaseData): Promise<void> {
    await this.setCachedCase(caseData.id, caseData);
  }

  async getCaseById(id: string): Promise<CaseData | null> {
    return this.getCachedCase(id);
  }

  async getSearchHistory(sessionId: string, options: any = {}): Promise<any[]> {
    return this.getSearchLogs({ ...options, sessionId });
  }

  async getAnalytics(): Promise<any> {
    return this.getSearchStats();
  }

  async getPopularCourts(): Promise<any[]> {
    return new Promise((resolve, reject) => {
      if (!this.db) return reject(new Error('Database not initialized'));
      
      this.db.all(`
        SELECT court_id, COUNT(*) as search_count 
        FROM search_logs 
        WHERE created_at > datetime('now', '-30 days')
        GROUP BY court_id 
        ORDER BY search_count DESC 
        LIMIT 10
      `, [], (err, rows) => {
        if (err) reject(err);
        else resolve(rows || []);
      });
    });
  }

  async getCourtStats(courtId: string): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.db) return reject(new Error('Database not initialized'));
      
      this.db.get(`
        SELECT 
          COUNT(*) as total_searches,
          COUNT(DISTINCT session_id) as unique_users,
          AVG(response_time) as avg_response_time
        FROM search_logs 
        WHERE court_id = ? AND created_at > datetime('now', '-30 days')
      `, [courtId], (err, row) => {
        if (err) reject(err);
        else resolve(row || {});
      });
    });
  }

  async addBookmark(sessionId: string, caseId: string): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.db) return reject(new Error('Database not initialized'));
      
      this.db.run(`
        INSERT OR REPLACE INTO bookmarks (session_id, case_id, created_at)
        VALUES (?, ?, datetime('now'))
      `, [sessionId, caseId], (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  async removeBookmark(sessionId: string, caseId: string): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.db) return reject(new Error('Database not initialized'));
      
      this.db.run(`
        DELETE FROM bookmarks WHERE session_id = ? AND case_id = ?
      `, [sessionId, caseId], (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  async getUserBookmarks(sessionId: string): Promise<any[]> {
    return new Promise((resolve, reject) => {
      if (!this.db) return reject(new Error('Database not initialized'));
      
      this.db.all(`
        SELECT * FROM bookmarks WHERE session_id = ? ORDER BY created_at DESC
      `, [sessionId], (err, rows) => {
        if (err) reject(err);
        else resolve(rows || []);
      });
    });
  }

  async exportToCsv(options: any): Promise<string> {
    const logs = await this.getSearchLogs(options);
    const headers = 'timestamp,case_type,case_number,filing_year,success,response_time\n';
    const rows = logs.map(log => 
      `${log.searchTimestamp},${log.caseType},${log.caseNumber},${log.filingYear},${log.success},${log.responseTime}`
    ).join('\n');
    return headers + rows;
  }

  async exportToJson(options: any): Promise<any> {
    return this.getSearchLogs(options);
  }

  async cleanupOldData(): Promise<any> {
    const logsDeleted = await this.cleanupOldLogs();
    const cacheDeleted = await this.cleanupExpiredCache();
    return { logsDeleted, cacheDeleted };
  }

  async getSystemStats(): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.db) return reject(new Error('Database not initialized'));
      
      this.db.get(`
        SELECT 
          (SELECT COUNT(*) FROM search_logs) as total_searches,
          (SELECT COUNT(*) FROM case_cache) as cached_cases,
          (SELECT COUNT(DISTINCT session_id) FROM search_logs) as unique_users
      `, [], (err, row) => {
        if (err) reject(err);
        else resolve(row || {});
      });
    });
  }
}

// Export singleton instance
export const database = new EnhancedDatabase({
  path: process.env.DATABASE_PATH || './data/court_cases.db',
  enableWAL: true,
  busyTimeout: 30000,
  maxConnections: 10
});

export default database;
