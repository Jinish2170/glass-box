// frontend/src/lib/api.ts
const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

export interface AuditResult {
  url: string;
  health_score: number;
  industry: string;             // NEW
  industry_benchmark: number;   // NEW
  screenshot_base64: string;    // NEW
  missing_features: string[];
  opportunity_summary: string;
}

export async function scanWebsite(url: string): Promise<AuditResult> {
  const response = await fetch(`${API_URL}/api/auditor/scan`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ url }),
  });

  if (!response.ok) {
    throw new Error('Audit scan failed');
  }

  return response.json();
}