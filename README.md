# Court Case Lookup - Delhi High Court

A web application that allows users to search for case details from the Delhi High Court and view metadata, parties information, hearing dates, and download court orders/judgments.

## 🏛️ Court Target

This application targets the **Delhi High Court** (https://delhihighcourt.nic.in/) case status portal.

## ✨ Features

- Simple web form with case type dropdown, case number input, and filing year selection
- Real-time case information fetching from Delhi High Court website
- Display of case metadata including:
  - Parties' names (Petitioner vs Respondent)
  - Filing date and next hearing dates
  - Case status
  - Orders and judgments with PDF download links
- SQLite database logging of all search queries and responses
- Rate limiting and security measures
- Error handling for invalid case numbers and site downtime
- PDF download proxy for court documents

## 🛠️ Tech Stack

- **Frontend**: React 18 + TypeScript + Vite + Tailwind CSS
- **Backend**: Node.js + Express.js + TypeScript
- **Database**: SQLite3
- **Web Scraping**: Puppeteer + Cheerio
- **Security**: Helmet.js, CORS, Rate Limiting
- **UI Components**: Lucide React icons

## 🚀 Setup Instructions

### Prerequisites

- Node.js 18+ and npm
- Git

### Installation

1. **Clone the repository**
   ```bash
   git clone <your-repo-url>
   cd Task1
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Environment Setup**
   
   Create a `.env` file in the root directory:
   ```env
   PORT=3001
   NODE_ENV=development
   RATE_LIMIT_POINTS=10
   RATE_LIMIT_DURATION=60
   ```

4. **Run the application**
   ```bash
   # Development mode (runs both frontend and backend)
   npm run dev
   
   # Or run separately:
   npm run dev:client  # Frontend on http://localhost:5173
   npm run dev:server  # Backend on http://localhost:3001
   ```

5. **Build for production**
   ```bash
   npm run build
   ```


## 🔧 CAPTCHA Strategy

### Current Approach: Automated CAPTCHA Solving (Tesseract.js)

The Delhi High Court website occasionally presents image-based CAPTCHA challenges. The application now uses automated OCR (Tesseract.js) to solve these CAPTCHAs:

1. **Detection**: The scraper detects when a CAPTCHA image is present
2. **OCR**: The CAPTCHA image is automatically recognized using Tesseract.js
3. **Bypass Attempts**: 
   - Using realistic User-Agent headers
   - Implementing proper delays between requests
   - Session management to maintain state

**Manual entry is no longer required in the frontend.**

### Alternative Strategies Considered:

- **CAPTCHA Solving Services**: Integration with 2captcha or similar services (can be added for more complex CAPTCHAs)
- **Manual Intervention**: Previously required, now replaced by automated OCR

## 📁 Project Structure

```
Task1/
├── src/                    # React frontend
│   ├── App.tsx            # Main application component
│   ├── main.tsx           # React entry point
│   └── index.css          # Tailwind CSS styles
├── server/                # Express backend
│   └── index.ts           # API server with web scraping
├── package.json           # Dependencies and scripts
├── vite.config.ts         # Vite configuration
├── tailwind.config.js     # Tailwind CSS configuration
├── tsconfig.json          # TypeScript configuration
└── README.md             # This file
```

## 🔌 API Endpoints

### POST `/api/search-case`
Search for a case in Delhi High Court

**Request Body:**
```json

{
  "caseType": "W.P.(C)",
  "caseNumber": "12345",
  "filingYear": "2024"
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "id": "W.P.(C)-12345-2024",
    "caseNumber": "W.P.(C) 12345/2024",
    "caseType": "W.P.(C)",
    "filingYear": "2024",
    "parties": {
      "petitioner": "John Doe",
      "respondent": "State of Delhi"
    },
    "filingDate": "15/01/2024",
    "nextHearingDate": "20/08/2024",
    "status": "Active",
    "orders": [
      {
        "date": "15/01/2024",
        "title": "Initial Order",
        "pdfUrl": "https://delhihighcourt.nic.in/order123.pdf"
      }
    ],
    "lastUpdated": "2024-08-02T10:30:00.000Z"
  }
}
```

### GET `/api/download-pdf?url=<pdf_url>`
Download PDF documents from court website

### GET `/api/health`
Health check endpoint with system status

### GET `/api/admin/logs`
View search logs (basic admin interface)

## 🛡️ Security Features

- **Rate Limiting**: 10 requests per minute per IP address
- **Input Validation**: Sanitization of all user inputs
- **CORS Protection**: Configured for cross-origin requests
- **Helmet.js**: Security headers and protections
- **URL Validation**: PDF downloads only from allowed court domains
- **SQL Injection Prevention**: Parameterized queries

## 📊 Database Schema

```sql
CREATE TABLE search_logs (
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
);
```

## 🧪 Testing

### Manual Testing Steps

1. **Valid Case Search**:
   - Select case type: "W.P.(C)"
   - Enter case number: "1234"
   - Select filing year: "2024"
   - Click "Search Case"

2. **Invalid Case Search**:
   - Enter non-existent case number
   - Verify error handling

3. **PDF Download**:
   - Search for a case with orders
   - Click download button on any PDF link

### Sample Environment Variables

```env
# Server Configuration
PORT=3001
NODE_ENV=development

# Rate Limiting
RATE_LIMIT_POINTS=10
RATE_LIMIT_DURATION=60

# Database
DB_PATH=./court_cases.db

# Scraping Configuration
HEADLESS_BROWSER=true
BROWSER_TIMEOUT=30000
```

## 🚨 Legal Notice

This application scrapes publicly available information from court websites. Please ensure:

- Compliance with the website's terms of service
- Respectful usage with appropriate delays between requests
- No commercial exploitation of court data
- Data accuracy is not guaranteed

## 🐛 Known Issues & Limitations

1. **CAPTCHA Dependency**: Automated CAPTCHA solving (OCR) is used for image-based CAPTCHAs. If the OCR fails, the search may not succeed.
2. **Site Changes**: Web scraping may break if court website layout changes
3. **Network Dependency**: Requires stable internet connection for scraping
4. **Rate Limits**: Court website may have its own rate limiting

## 🔄 Future Enhancements

- [x] Automated CAPTCHA solving integration (Tesseract.js)
- [ ] Support for multiple court websites
- [ ] Advanced case search filters
- [ ] Case monitoring and notifications
- [ ] API caching for frequent searches
- [ ] Mobile-responsive improvements

## 📝 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Add tests if applicable
5. Submit a pull request

## 📞 Support

For issues and questions:
- Create an issue in the GitHub repository
- Check the health endpoint: `GET /api/health`
- Review search logs: `GET /api/admin/logs`

---

**Disclaimer**: This is a demonstration project for educational purposes. Use responsibly and in accordance with applicable laws and website terms of service.
