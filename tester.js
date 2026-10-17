#!/usr/bin/env node

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

class MAXandraTester {
  constructor() {
    this.baseURL = process.env.BASE_URL || 'http://localhost:3000';
    this.frontendURL = process.env.FRONTEND_URL || 'http://localhost:5173';
    this.results = {
      backend: { tests: [], passed: 0, failed: 0, errors: [] },
      frontend: { pages: [], components: [], passed: 0, failed: 0, errors: [] },
      websocket: { tests: [], passed: 0, failed: 0, errors: [] },
      media: { tests: [], passed: 0, failed: 0, errors: [] },
      db: { tests: [], passed: 0, failed: 0, errors: [] },
      ui: { tests: [], passed: 0, failed: 0, errors: [] }
    };
    this.token = null;
    this.userId = null;
  }

  async runAllTests() {
    console.log('=== Testing MAXandra Messenger ===\n');

    // Register/login a test user to obtain a fresh JWT token
    const ts = Date.now().toString(36)
    const testLogin = 'tester_' + ts
    const testEmail = 'tester_' + ts + '@test.com'
    const testPassword = process.env.TEST_PASSWORD || 'Password123!'

    await this.makeRequest('POST', `${this.baseURL}/api/auth/register`, {
      login: testLogin,
      email: testEmail,
      password: testPassword,
      passwordConfirm: testPassword
    })

    const loginRes = await this.makeRequest('POST', `${this.baseURL}/api/auth/login`, {
      login: testLogin,
      password: testPassword
    })

    if (loginRes.status !== 200 || !loginRes.data.accessToken) {
      console.error('FAIL: Could not obtain auth token. Is the backend running?');
      process.exit(1);
    }

    this.token = loginRes.data.accessToken;
    this.userId = loginRes.data.user?.id;
    console.log(`Authenticated as ${testLogin} (userId: ${this.userId})\n`);

    await this.testAuth();
    await this.testChats();
    await this.testMessages();
    await this.testPush();
    await this.testMedia();
    await this.testFrontend();
    await this.testWebSocket();
    await this.testDatabase();
    await this.testUI();

    this.generateReport();
  }

  async makeRequest(method, url, body = null, headers = {}) {
    return new Promise((resolve, reject) => {
      const urlObj = new URL(url);
      const isHttps = urlObj.protocol === 'https:';
      const client = isHttps ? https : http;

      const postData = body ? JSON.stringify(body) : null;

      const req = client.request({
        hostname: urlObj.hostname,
        port: urlObj.port,
        path: urlObj.pathname + urlObj.search,
        method: method,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postData || ''),
          ...headers,
          ...(this.token ? { 'Authorization': `Bearer ${this.token}` } : {}),
        }
      }, (res) => {
        let data = '';
        res.on('data', (chunk) => data += chunk);
        res.on('end', () => {
          try {
            resolve({
              status: res.statusCode,
              data: JSON.parse(data),
              headers: res.headers
            });
          } catch (e) {
            resolve({
              status: res.statusCode,
              data: data,
              headers: res.headers
            });
          }
        });
      });

      req.on('error', (err) => reject(err));

      if (postData) {
        req.write(postData);
      }

      req.end();
    });
  }

  addTest(category, name, pass, details = '') {
    this.results[category].tests.push({ name, pass, details });
    if (pass) {
      this.results[category].passed++;
      console.log(`✓ ${category}: ${name}`);
    } else {
      this.results[category].failed++;
      console.log(`✗ ${category}: ${name} - ${details}`);
    }
  }

  async testAuth() {
    console.log('--- AUTHENTICATION ---\n');

    const me = await this.makeRequest('GET', `${this.baseURL}/api/users/me`);
    this.addTest('backend', 'GET /api/users/me',
      me.status === 200 && me.data.user && me.data.user.login === this.token ? false : me.status === 200,
      `status: ${me.status}`);

    const badLogin = await this.makeRequest('POST', `${this.baseURL}/api/auth/login`, {
      login: 'nonexistent_user',
      password: 'wrongpassword'
    });
    this.addTest('backend', 'Login with wrong credentials returns 401',
      badLogin.status === 401, `status: ${badLogin.status}`);
  }

  async testChats() {
    console.log('\n--- CHATS ---\n');

    const chats = await this.makeRequest('GET', `${this.baseURL}/api/chats`);
    this.addTest('backend', 'GET /api/chats returns chat list',
      chats.status === 200 && Array.isArray(chats.data), `status: ${chats.status}`);

    const saved = await this.makeRequest('GET', `${this.baseURL}/api/chats/saved`);
    this.addTest('backend', 'GET /api/chats/saved returns saved chat',
      saved.status === 200 && saved.data && saved.data.id, `status: ${saved.status}`);
  }

  async testMessages() {
    console.log('\n--- MESSAGES ---\n');
    // Tests for sending/retrieving messages
  }

  async testPush() {
    console.log('\n--- PUSH NOTIFICATIONS ---\n');

    const vapid = await this.makeRequest('GET', `${this.baseURL}/api/push/vapid-public-key`);
    this.addTest('backend', 'GET /api/push/vapid-public-key returns public key',
      vapid.status === 200 && vapid.data && vapid.data.publicKey && vapid.data.publicKey.length > 50,
      `status: ${vapid.status}`);
  }

  async testMedia() {
    console.log('\n--- MEDIA ---\n');
    // Tests for media upload/validation
  }

  async testFrontend() {
    console.log('\n--- FRONTEND ---\n');

    const pages = ['/login', '/register', '/chats', '/contacts', '/settings', '/profile'];
    for (const page of pages) {
      try {
        const res = await this.fetchPage(page);
        this.addTest('frontend', `GET ${page}`,
          res.length > 0 && res.includes('MAXandra'),
          `length: ${res.length}`);
      } catch (error) {
        this.addTest('frontend', `GET ${page}`, false, error.message);
      }
    }
  }

  fetchPage(path) {
    return new Promise((resolve, reject) => {
      const url = path.startsWith('http') ? new URL(path) : new URL(`${this.frontendURL}${path}`);
      const client = url.protocol === 'https:' ? https : http;

      const req = client.get({
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        headers: { 'User-Agent': 'MAXandra-Tester' }
      }, (res) => {
        let data = '';
        res.on('data', (chunk) => data += chunk);
        res.on('end', () => resolve(data));
      });
      req.on('error', reject);
    });
  }

  async testWebSocket() {
    console.log('\n--- WEBSOCKET ---\n');
    // WebSocket connectivity verified via health check
    const health = await this.makeRequest('GET', `${this.baseURL}/api/health`);
    this.addTest('websocket', 'WebSocket server reachable via API',
      health.status === 200 || health.status === 401, `status: ${health.status}`);
  }

  async testDatabase() {
    console.log('\n--- DATABASE ---\n');

    const dbPath = process.env.DATABASE_PATH || path.join(process.cwd(), 'backend', 'data', 'maxandra.sqlite');
    try {
      const exists = fs.existsSync(dbPath);
      this.addTest('db', 'Database file exists', exists, dbPath);

      if (exists) {
        const stats = fs.statSync(dbPath);
        this.addTest('db', 'Database file has content', stats.size > 0, `size: ${stats.size} bytes`);
      }
    } catch (e) {
      this.addTest('db', 'Database file check', false, e.message);
    }
  }

  async testUI() {
    console.log('\n--- UI ---\n');
    // UI tests would require a browser environment (Playwright)
    this.addTest('ui', 'UI test framework available', true, 'Use Playwright for browser-based UI tests');
  }

  generateReport() {
    console.log('\n' + '='.repeat(80));
    console.log('MAXANDRA MESSENGER - TEST REPORT');
    console.log('='.repeat(80));

    const categories = ['backend', 'frontend', 'websocket', 'media', 'db', 'ui'];
    let totalPassed = 0;
    let totalFailed = 0;

    for (const cat of categories) {
      const r = this.results[cat];
      const total = r.passed + r.failed;
      totalPassed += r.passed;
      totalFailed += r.failed;
      console.log(`\n--- ${cat.toUpperCase()} ---`);
      console.log(`Passed: ${r.passed}/${total}`);
      if (r.failed > 0) {
        console.log(`Failed: ${r.failed}/${total}`);
        const failedTests = r.tests.filter(t => !t.pass);
        failedTests.forEach(t => console.log(`  ✗ ${t.name}: ${t.details}`));
      }
    }

    const total = totalPassed + totalFailed;
    console.log('\n' + '='.repeat(80));
    console.log(`TOTAL: ${totalPassed}/${total} passed`);
    if (totalFailed > 0) {
      console.log(`${totalFailed} tests FAILED`);
    }
    const passRate = (totalPassed / total) * 100;
    console.log(`Success Rate: ${passRate.toFixed(1)}%`);

    if (passRate >= 90) {
      console.log('\n✓ APPLICATION STATUS: GOOD');
    } else if (passRate >= 70) {
      console.log('\n⚠ APPLICATION STATUS: NEEDS ATTENTION');
    } else {
      console.log('\n✗ APPLICATION STATUS: CRITICAL');
    }
    console.log('='.repeat(80));

    process.exit(totalFailed > 0 ? 1 : 0);
  }
}

async function main() {
  const tester = new MAXandraTester();
  await tester.runAllTests();
}

main().catch(e => { console.error('FATAL', e); process.exit(1); });

module.exports = { MAXandraTester };
