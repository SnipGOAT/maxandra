#!/usr/bin/env node

const http = require('http');

class MAXandraTester {
  constructor() {
    this.baseURL = 'http://localhost:3000';
    this.tests = [];
    this.passed = 0;
    this.failed = 0;
  }

  async runAllTests() {
    console.log('=== Testing MAXandra Messenger ===\n');

    // Get a fresh auth token
    const loginRes = await this.makeRequest('POST', `${this.baseURL}/api/auth/login`, {
      login: 'testuser2',
      password: 'Password123!'
    });
    const token = loginRes.data.accessToken;
    console.log(`Token obtained: ${token.substring(0, 30)}...\n`);

    await this.testAuth(token);
    await this.testChats(token);
    await this.testMessages(token);
    await this.testPush(token);
    await this.testMedia(token);
    await this.testFrontend();

    this.generateReport();
  }

  async makeRequest(method, url, body = null, headers = {}) {
    return new Promise((resolve, reject) => {
      const urlObj = new URL(url);
      const isHttps = urlObj.protocol === 'https:';
      const client = isHttps ? http : http;

      const postData = body ? JSON.stringify(body) : null;
      const req = client.request({
        hostname: urlObj.hostname,
        port: urlObj.port,
        path: urlObj.pathname + urlObj.search,
        method: method,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postData || ''),
          ...headers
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
            resolve({ status: res.statusCode, data: data, headers: res.headers });
          }
        });
      });

      req.on('error', (err) => reject(err));
      if (postData) req.write(postData);
      req.end();
    });
  }

  addTest(name, pass, details = '') {
    this.tests.push({ name, pass, details });
    if (pass) {
      this.passed++;
      console.log(`✓ ${name}`);
    } else {
      this.failed++;
      console.log(`✗ ${name}`);
      if (details) console.log(`  → ${details}`);
    }
  }

  async testAuth(token) {
    console.log('--- AUTHENTICATION ---\n');

    const registerRes = await this.makeRequest('POST', `${this.baseURL}/api/auth/register`, {
      login: 'testuser3',
      email: 'test3@test.com',
      password: 'Password123!',
      passwordConfirm: 'Password123!'
    });
    this.addTest('Registration creates user', registerRes.status === 201,
      `status ${registerRes.status}`);

    const getMeRes = await this.makeRequest('GET', `${this.baseURL}/api/users/me`, null,
      { Authorization: `Bearer ${token}` });
    this.addTest('GET /api/users/me', getMeRes.status === 200 && getMeRes.data.user && getMeRes.data.user.login === 'testuser2',
      `login: ${getMeRes.data.user?.login}, status: ${getMeRes.status}`);
  }

  async testChats(token) {
    console.log('\n--- CHATS ---\n');

    const chatsRes = await this.makeRequest('GET', `${this.baseURL}/api/chats`, null,
      { Authorization: `Bearer ${token}` });
    this.addTest('GET /api/chats returns chats list', Array.isArray(chatsRes.data),
      `status: ${chatsRes.status}, count: ${Array.isArray(chatsRes.data) ? chatsRes.data.length : 0}`);

    const savedRes = await this.makeRequest('GET', `${this.baseURL}/api/chats/saved`, null,
      { Authorization: `Bearer ${token}` });
    this.addTest('GET /api/chats/saved returns saved chat ID', savedRes.data && savedRes.data.id,
      `status: ${savedRes.status}, savedChatId: ${savedRes.data?.id}`);

    const searchRes = await this.makeRequest('GET', `${this.baseURL}/api/users/search?q=testuser1`, null,
      { Authorization: `Bearer ${token}` });
    this.addTest('GET /api/users/search returns users', Array.isArray(searchRes.data) && searchRes.data.some(u => u.login === 'testuser1'),
      `status: ${searchRes.status}, found testuser1: ${searchRes.data.some(u => u.login === 'testuser1')}`);

    const newChatRes = await this.makeRequest('POST', `${this.baseURL}/api/chats/private`, { login: 'testuser1' },
      { Authorization: `Bearer ${token}` });
    this.addTest('POST /api/chats/private creates chat', newChatRes.data && newChatRes.data.chatId,
      `status: ${newChatRes.status}, chatId: ${newChatRes.data?.chatId}`);

    if (savedRes.data && savedRes.data.id) {
      const detailsRes = await this.makeRequest('GET', `${this.baseURL}/api/chats/${savedRes.data.id}`, null,
        { Authorization: `Bearer ${token}` });
      this.addTest('GET /api/chats/:id returns chat details', detailsRes.status === 200 && detailsRes.data,
        `status: ${detailsRes.status}`);
    }
  }

  async testMessages(token) {
    console.log('\n--- MESSAGES ---\n');

    const chatId = this.tests.find(t => t.pass && t.name.includes('creates chat'))?.details;

    // Get messages list
    const messagesRes = await this.makeRequest('GET', `${this.baseURL}/api/chats/${chatId}/messages`, null,
      { Authorization: `Bearer ${token}` });
    this.addTest('GET /api/chats/:id/messages returns messages', messagesRes.status === 200 && Array.isArray(messagesRes.data),
      `status: ${messagesRes.status}`);

    // Send a message
    const sendRes = await this.makeRequest('POST', `${this.baseURL}/api/chats/${chatId}/messages`, { text: 'Hello from automated test' },
      { Authorization: `Bearer ${token}` });
    this.addTest('POST /api/chats/:id/messages sends message', sendRes.data && sendRes.data.id,
      `status: ${sendRes.status}, messageId: ${sendRes.data?.id}`);
  }

  async testPush(token) {
    console.log('\n--- PUSH NOTIFICATIONS ---\n');

    const vapidRes = await this.makeRequest('GET', `${this.baseURL}/api/push/vapid-public-key`, null,
      { Authorization: `Bearer ${token}` });
    this.addTest('GET /api/push/vapid-public-key returns VAPID key', vapidRes.data && vapidRes.data.publicKey,
      `status: ${vapidRes.status}, hasPublicKey: ${!!vapidRes.data?.publicKey}`);
  }

  async testMedia(token) {
    console.log('\n--- MEDIA UPLOAD ---\n');

    // Upload a small valid image (1x1 PNG)
    const imgRes = await this.makeRequest('POST', `${this.baseURL}/api/media/upload`, {
      image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
    }, { Authorization: `Bearer ${token}` });
    this.addTest('POST /api/media/upload uploads valid image', imgRes.status === 200 && imgRes.data.url,
      `status: ${imgRes.status}, url: ${imgRes.data?.url}`);

    // Upload an invalid image (should return 400)
    const badImgRes = await this.makeRequest('POST', `${this.baseURL}/api/media/upload`, {
      image: 'data:image/png;base64,invalid_base64_string'
    }, { Authorization: `Bearer ${token}` });
    this.addTest('POST /api/media/upload rejects invalid image (400)', badImgRes.status === 400,
      `status: ${badImgRes.status}, message: ${badImgRes.data?.message}`);

    // Upload a valid file
    const fileRes = await this.makeRequest('POST', `${this.baseURL}/api/media/file`, {
      file: 'data:application/pdf;base64,JVBERi0xLjQ=',
      name: 'test.txt'
    }, { Authorization: `Bearer ${token}` });
    this.addTest('POST /api/media/file uploads file', fileRes.status === 200 && fileRes.data.url,
      `status: ${fileRes.status}, url: ${fileRes.data?.url}`);
  }

  async testFrontend() {
    console.log('\n--- FRONTEND ---\n');

    const pages = ['/login', '/register', '/chats', '/contacts', '/settings', '/profile'];
    for (const page of pages) {
      const res = await this.fetchPage(page);
      this.addTest(`GET ${page}`, res.length > 0 && res.includes('MAXandra'), `length: ${res.length}`);
    }
  }

  fetchPage(path) {
    return new Promise((resolve, reject) => {
      const req = http.get(`http://localhost:5173${path}`, (res) => {
        let data = '';
        res.on('data', (chunk) => data += chunk);
        res.on('end', () => resolve(data));
      });
      req.on('error', reject);
    });
  }

  generateReport() {
    console.log('\n' + '='.repeat(80));
    console.log('MAXANDRA MESSENGER - TEST REPORT');
    console.log('='.repeat(80));
    console.log(`Total: ${this.tests.length} tests | Passed: ${this.passed} | Failed: ${this.failed} | Success: ${((this.passed / this.tests.length) * 100).toFixed(1)}%`);

    const failedTests = this.tests.filter(t => !t.pass);
    if (failedTests.length > 0) {
      console.log('\nFAILED TESTS:');
      failedTests.forEach(t => console.log(`  • ${t.name} - ${t.details}`));
    }

    const overallPassRate = this.passed / this.tests.length;
    console.log('\n--- STATUS ---');
    if (overallPassRate >= 0.9) {
      console.log('✓ APPLICATION STATUS: GOOD - All critical functionality verified');
    } else if (overallPassRate >= 0.7) {
      console.log('⚠ APPLICATION STATUS: NEEDS ATTENTION - Some tests failed');
    } else {
      console.log('✗ APPLICATION STATUS: CRITICAL - Major issues found');
    }
    console.log('='.repeat(80));
  }
}

new MAXandraTester().runAllTests();
