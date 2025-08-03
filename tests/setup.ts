// Jest setup file
import { jest } from '@jest/globals';

// Mock Puppeteer for tests
jest.mock('puppeteer', () => ({
  launch: jest.fn(() =>
    Promise.resolve({
      newPage: jest.fn(() =>
        Promise.resolve({
          setUserAgent: jest.fn(),
          goto: jest.fn(),
          waitForSelector: jest.fn(),
          select: jest.fn(),
          type: jest.fn(),
          click: jest.fn(),
          waitForNavigation: jest.fn(),
          content: jest.fn(() => Promise.resolve('<html><body>Mock HTML</body></html>')),
          $: jest.fn(),
        })
      ),
      close: jest.fn(),
    })
  ),
}));

// Mock SQLite for tests
jest.mock('sqlite3', () => ({
  Database: jest.fn(() => ({
    run: jest.fn().mockImplementation((...args: any[]) => {
      const callback = args[args.length - 1];
      if (typeof callback === 'function') callback(null);
    }),
    get: jest.fn().mockImplementation((...args: any[]) => {
      const callback = args[args.length - 1];
      if (typeof callback === 'function') callback(null, {});
    }),
    all: jest.fn().mockImplementation((...args: any[]) => {
      const callback = args[args.length - 1];
      if (typeof callback === 'function') callback(null, []);
    }),
    close: jest.fn(),
  })),
}));
