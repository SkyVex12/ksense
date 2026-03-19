# Healthcare API Risk Scoring

This project integrates with the DemoMed Healthcare API to retrieve patient data, handle real-world API issues (rate limiting, retries, inconsistent data), and compute risk scores.

## Features
- Handles pagination, retries (429/5xx), and API instability
- Normalizes inconsistent/malformed data
- Computes risk scores:
  - Blood Pressure
  - Temperature
  - Age
- Generates:
  - High-risk patients (score ≥ 4)
  - Fever patients (≥ 99.6°F)
  - Data quality issues

## Setup

```bash
npm install
npx ts-node index.ts