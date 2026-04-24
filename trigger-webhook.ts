import * as dotenv from 'dotenv';
dotenv.config();

async function main() {
  const url = 'http://localhost:4000/webhook/crash';
  const payload = {
    functionName: 'validateTimeFormat',
    errorMessage: "FEATURE REQUEST: Do not alter any existing logic. Insert a new line at the very top of the function body containing exactly: console.log('This PR was generated automatically by Code-Mind E2E webhook test'); // Webhook Test. Keep all surrounding code and brackets intact.",
    filePath: '/Users/swanithpidugu/swanith/DreamPlanner/backend/src/utils/validators.ts',
    curlCommand: 'curl -X POST http://localhost:8080/api/mock -d \'{"test": true}\''
  };

  console.log('Firing webhook to', url, '...');
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  const text = await res.text();
  console.log('Response:', res.status, text);
}

main().catch(console.error);
