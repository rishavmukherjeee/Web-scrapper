import React, { useState } from 'react';
import { Search, FileText, Calendar, Users, Download, AlertCircle, CheckCircle, Loader2 } from 'lucide-react';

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
  orders: Array<{
    date: string;
    title: string;
    pdfUrl: string;
  }>;
  lastUpdated: string;
}

interface SearchResult {
  success: boolean;
  data?: CaseData;
  error?: string;
  message?: string;
}

const CASE_TYPES = [
  'W.P.(C)',
  'CRL.M.C.',
  'FAO',
  'RFA',
  'CM',
  'CRL.A.',
  'W.P.(CRL)',
  'BAIL APPLN.',
  'ARB.A.',
  'CS(COMM)',
  'CS(OS)',
  'CRP'
];

function App() {
  const [formData, setFormData] = useState({
    caseType: '',
    caseNumber: '',
    filingYear: new Date().getFullYear().toString()
  });
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [captchaToken, setCaptchaToken] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!formData.caseType || !formData.caseNumber || !formData.filingYear) {
      setResult({
        success: false,
        error: 'Please fill in all required fields'
      });
      return;
    }

    setLoading(true);
    setResult(null);

    try {
      const response = await fetch('/api/search-case', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...formData,
          captchaToken
        }),
      });

      const data: SearchResult = await response.json();
      setResult(data);
    } catch (error) {
      setResult({
        success: false,
        error: 'Network error. Please try again later.'
      });
    } finally {
      setLoading(false);
      setCaptchaToken('');
    }
  };

  const handleDownload = async (pdfUrl: string, filename: string) => {
    try {
      const response = await fetch(`/api/download-pdf?url=${encodeURIComponent(pdfUrl)}`);
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch (error) {
      alert('Failed to download PDF. Please try again.');
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100">
      <div className="container mx-auto px-4 py-8">
        <header className="text-center mb-8">
          <div className="inline-flex items-center gap-3 mb-4">
            <div className="w-12 h-12 bg-red-600 rounded-full flex items-center justify-center">
              <FileText className="w-6 h-6 text-white" />
            </div>
            <h1 className="text-3xl font-bold text-gray-900">Delhi High Court Case Lookup</h1>
          </div>
          <p className="text-gray-600 max-w-2xl mx-auto">
            Search for case details, view metadata, and access latest orders and judgments from the Delhi High Court
          </p>
        </header>

        <div className="max-w-4xl mx-auto">
          <div className="bg-white rounded-xl shadow-lg p-6 mb-8">
            <form onSubmit={handleSubmit} className="space-y-6">
              <div className="grid md:grid-cols-3 gap-6">
                <div>
                  <label htmlFor="caseType" className="block text-sm font-medium text-gray-700 mb-2">
                    Case Type *
                  </label>
                  <select
                    id="caseType"
                    value={formData.caseType}
                    onChange={(e) => setFormData({ ...formData, caseType: e.target.value })}
                    className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all"
                    required
                  >
                    <option value="">Select Case Type</option>
                    {CASE_TYPES.map(type => (
                      <option key={type} value={type}>{type}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="caseNumber" className="block text-sm font-medium text-gray-700 mb-2">
                    Case Number *
                  </label>
                  <input
                    type="text"
                    id="caseNumber"
                    value={formData.caseNumber}
                    onChange={(e) => setFormData({ ...formData, caseNumber: e.target.value })}
                    placeholder="e.g., 12345"
                    className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="filingYear" className="block text-sm font-medium text-gray-700 mb-2">
                    Filing Year *
                  </label>
                  <select
                    id="filingYear"
                    value={formData.filingYear}
                    onChange={(e) => setFormData({ ...formData, filingYear: e.target.value })}
                    className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all"
                    required
                  >
                    {Array.from({ length: 10 }, (_, i) => {
                      const year = new Date().getFullYear() - i;
                      return (
                        <option key={year} value={year}>{year}</option>
                      );
                    })}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="captchaToken" className="block text-sm font-medium text-gray-700 mb-2">
                  CAPTCHA Token (if required)
                </label>
                <input
                  type="text"
                  id="captchaToken"
                  value={captchaToken}
                  onChange={(e) => setCaptchaToken(e.target.value)}
                  placeholder="Enter CAPTCHA token if prompted by the court website"
                  className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all"
                />
                <p className="text-xs text-gray-500 mt-1">
                  If the court website shows a CAPTCHA, solve it manually and enter any required token here
                </p>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-medium py-3 px-6 rounded-lg transition-colors flex items-center justify-center gap-2"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    Searching...
                  </>
                ) : (
                  <>
                    <Search className="w-5 h-5" />
                    Search Case
                  </>
                )}
              </button>
            </form>
          </div>

          {result && (
            <div className="bg-white rounded-xl shadow-lg p-6">
              {result.success && result.data ? (
                <div className="space-y-6">
                  <div className="flex items-center gap-2 text-green-600">
                    <CheckCircle className="w-5 h-5" />
                    <h2 className="text-xl font-semibold">Case Found</h2>
                  </div>

                  <div className="grid md:grid-cols-2 gap-6">
                    <div className="space-y-4">
                      <div>
                        <h3 className="font-medium text-gray-900 mb-2">Case Details</h3>
                        <div className="bg-gray-50 p-4 rounded-lg space-y-2">
                          <p><span className="font-medium">Case Number:</span> {result.data.caseNumber}</p>
                          <p><span className="font-medium">Type:</span> {result.data.caseType}</p>
                          <p><span className="font-medium">Status:</span> {result.data.status}</p>
                        </div>
                      </div>

                      <div>
                        <h3 className="font-medium text-gray-900 mb-2 flex items-center gap-2">
                          <Users className="w-4 h-4" />
                          Parties
                        </h3>
                        <div className="bg-gray-50 p-4 rounded-lg space-y-2">
                          <p><span className="font-medium">Petitioner:</span> {result.data.parties.petitioner}</p>
                          <p><span className="font-medium">Respondent:</span> {result.data.parties.respondent}</p>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-4">
                      <div>
                        <h3 className="font-medium text-gray-900 mb-2 flex items-center gap-2">
                          <Calendar className="w-4 h-4" />
                          Important Dates
                        </h3>
                        <div className="bg-gray-50 p-4 rounded-lg space-y-2">
                          <p><span className="font-medium">Filing Date:</span> {result.data.filingDate}</p>
                          <p><span className="font-medium">Next Hearing:</span> {result.data.nextHearingDate}</p>
                          <p><span className="font-medium">Last Updated:</span> {result.data.lastUpdated}</p>
                        </div>
                      </div>
                    </div>
                  </div>

                  {result.data.orders.length > 0 && (
                    <div>
                      <h3 className="font-medium text-gray-900 mb-4 flex items-center gap-2">
                        <FileText className="w-4 h-4" />
                        Orders & Judgments
                      </h3>
                      <div className="space-y-3">
                        {result.data.orders.map((order, index) => (
                          <div key={index} className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                            <div>
                              <h4 className="font-medium text-gray-900">{order.title}</h4>
                              <p className="text-sm text-gray-600">{order.date}</p>
                            </div>
                            <button
                              onClick={() => handleDownload(order.pdfUrl, `${order.title}-${order.date}.pdf`)}
                              className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors"
                            >
                              <Download className="w-4 h-4" />
                              Download
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex items-center gap-2 text-red-600">
                  <AlertCircle className="w-5 h-5" />
                  <div>
                    <h2 className="text-xl font-semibold">Error</h2>
                    <p className="text-gray-600 mt-1">{result.error || result.message}</p>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <footer className="mt-12 text-center text-sm text-gray-500">
          <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4 max-w-2xl mx-auto">
            <p className="font-medium text-yellow-800 mb-2">⚠️ Legal Notice</p>
            <p className="text-yellow-700">
              This application scrapes publicly available information from court websites. 
              Use responsibly and in compliance with the website's terms of service. 
              Data accuracy is not guaranteed.
            </p>
          </div>
        </footer>
      </div>
    </div>
  );
}

export default App;