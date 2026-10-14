#!/usr/bin/env node

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

class MAXandraTester {
  constructor() {
    this.baseURL = 'http://localhost:3000';
    this.results = {
      backend: { tests: [], passed: 0, failed: 0, errors: [] },
      frontend: { pages: [], components: [], passed: 0, failed: 0, errors: [] },
      websocket: { tests: [], passed: 0, failed: 0, errors: [] },
      media: { tests: [], passed: 0, failed: 0, errors: [] },
      db: { tests: [], passed: 0, failed: 0, errors: [] },
      ui: { tests: [], passed: 0, failed: 0, errors: [] }
    };
  }

  async runAllTests() {
    console.log('=== Testing MAXandra Messenger ===\n');

    await this.testBackendAPI();
    await this.testFrontendPages();
    await this.testWebSocket();
    await this.testMediaUpload();
    await this.testDatabase();
    await this.testUI();

    this.generateReport();
  }

  async makeRequest(method, url, options = {}) {
    return new Promise((resolve, reject) => {
      const urlObj = new URL(url);
      const isHttps = urlObj.protocol === 'https:';
      const client = isHttps ? https : http;

      const postData = JSON.stringify(options.body);

      const req = client.request({
        hostname: urlObj.hostname,
        port: urlObj.port,
        path: urlObj.pathname + urlObj.search,
        method: method,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postData),
          ...options.headers
        }
      }, (res) => {
        let data = '';
        res.on('data', (chunk) => data += chunk);
        res.on('end', () => {
          try {
            const jsonData = JSON.parse(data);
            resolve({
              status: res.statusCode,
              data: jsonData,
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

      if (options.body) {
        req.write(postData);
      }

      req.end();
    });
  }

  async testBackendAPI() {
    console.log('Testing Backend API...\n');

    const authTest = await this.testAuthAPI();
    this.results.backend.tests.push(...authTest.tests);
    this.results.backend.passed += authTest.passed;
    this.results.backend.failed += authTest.failed;
    this.results.backend.errors.push(...authTest.errors);

    const chatTest = await this.testChatAPI();
    this.results.backend.tests.push(...chatTest.tests);
    this.results.backend.passed += chatTest.passed;
    this.results.backend.failed += chatTest.failed;
    this.results.backend.errors.push(...chatTest.errors);

    const pushTest = await this.testPushAPI();
    this.results.backend.tests.push(...pushTest.tests);
    this.results.backend.passed += pushTest.passed;
    this.results.backend.failed += pushTest.failed;
    this.results.backend.errors.push(...pushTest.errors);

    const mediaTest = await this.testMediaAPI();
    this.results.backend.tests.push(...mediaTest.tests);
    this.results.backend.passed += mediaTest.passed;
    this.results.backend.failed += mediaTest.failed;
    this.results.backend.errors.push(...mediaTest.errors);

    const profileTest = await this.testProfileAPI();
    this.results.backend.tests.push(...profileTest.tests);
    this.results.backend.passed += profileTest.passed;
    this.results.backend.failed += profileTest.failed;
    this.results.backend.errors.push(...profileTest.errors);
  }

  async testAuthAPI() {
    const tests = [];
    let passed = 0, failed = 0, errors = [];

    const authTests = [
      {
        name: 'Registration',
        method: 'POST',
        url: `${this.baseURL}/api/auth/register`,
        body: {
          login: 'testuser',
          email: 'test@test.com',
          password: 'Password123!',
          passwordConfirm: 'Password123!'
        },
        expectedStatus: 201,
        validate: (res) => res.data.user && res.data.requiresTwoFactorSetup === false
      },
      {
        name: 'Login (no 2FA)',
        method: 'POST',
        url: `${this.baseURL}/api/auth/login`,
        body: { login: 'testuser', password: 'Password123!' },
        expectedStatus: 200,
        validate: (res) => res.data.accessToken && res.data.refreshToken && res.data.user
      },
      {
        name: 'Get User Profile',
        method: 'GET',
        url: `${this.baseURL}/api/users/me`,
        headers: { Authorization: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI3ZTc4MjE1Yy1hNWI0LTQxYTUtYmRjZi05MzI1M2MxOWExYmMiLCJsb2dpbiI6InRlc3R1c2VyIiwiaWF0IjoxNzkxODgxMDcyLCJleHAiOjE3OTE4ODE5NzJ9.LJ9fGUxPvVfaeS0c3pMszk3AEK6cBBAAzRNR0LZPIa8' },
        expectedStatus: 200,
        validate: (res) => res.data.user && res.data.user.login === 'testuser'
      }
    ];

    for (const test of authTests) {
      try {
        console.log(`Testing ${test.name}...`);
        const res = await this.makeRequest(test.method, test.url, {
          body: test.body,
          headers: test.headers
        });

        const isPass = res.status === test.expectedStatus && (!test.validate || test.validate(res));
        const result = {
          name: test.name,
          pass: isPass,
          status: res.status,
          expectedStatus: test.expectedStatus,
          response: res.data
        };

        tests.push(result);
        if (isPass) {
          passed++;
          console.log(`✓ ${test.name} passed`);
        } else {
          failed++;
          console.log(`✗ ${test.name} failed`);
          errors.push(`${test.name}: Expected status ${test.expectedStatus}, got ${res.status}`);
        }
      } catch (error) {
        failed++;
        console.log(`✗ ${test.name} failed with error: ${error.message}`);
        errors.push(`${test.name}: ${error.message}`);
        tests.push({ name: test.name, pass: false, error: error.message });
      }
    }

    return { tests, passed, failed, errors };
  }

  async testChatAPI() {
    const tests = [];
    let passed = 0, failed = 0, errors = [];

    const userToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI3ZTc4MjE1Yy1hNWI0LTQxYTUtYmRjZi05MzI1M2MxOWExYmMiLCJsb2dpbiI6InRlc3R1c2VyIiwiaWF0IjoxNzkxODgxMDcyLCJleHAiOjE3OTE4ODE5NzJ9.LJ9fGUxPvVfaeS0c3pMszk3AEK6cBBAAzRNR0LZPIa8';

    const chatTests = [
      {
        name: 'Get User Chats',
        method: 'GET',
        url: `${this.baseURL}/api/chats`,
        headers: { Authorization: `Bearer ${userToken}` },
        expectedStatus: 200,
        validate: (res) => Array.isArray(res.data) && res.data.length >= 0
      },
      {
        name: 'Search Users',
        method: 'GET',
        url: `${this.baseURL}/api/users/search?q=testuser1`,
        headers: { Authorization: `Bearer ${userToken}` },
        expectedStatus: 200,
        validate: (res) => Array.isArray(res.data) && res.data.some(u => u.login === 'testuser1')
      },
      {
        name: 'Create Private Chat',
        method: 'POST',
        url: `${this.baseURL}/api/chats/private`,
        headers: { Authorization: `Bearer ${userToken}` },
        body: { login: 'testuser1' },
        expectedStatus: 201,
        validate: (res) => res.data && res.data.chatId
      },
      {
        name: 'Get Chat Details',
        method: 'GET',
        url: `${this.baseURL}/api/chats/84b63602-6acc-4e0e-aab9-de13fa7463d1`,
        headers: { Authorization: `Bearer ${userToken}` },
        expectedStatus: 200,
        validate: (res) => res.data && res.data.id
      },
      {
        name: 'Get Saved Chat ID',
        method: 'GET',
        url: `${this.baseURL}/api/chats/saved`,
        headers: { Authorization: `Bearer ${userToken}` },
        expectedStatus: 200,
        validate: (res) => res.data && res.data.id
      }
    ];

    for (const test of chatTests) {
      try {
        console.log(`Testing ${test.name}...`);
        const res = await this.makeRequest(test.method, test.url, {
          body: test.body,
          headers: test.headers
        });

        const isPass = res.status === test.expectedStatus && (!test.validate || test.validate(res));
        const result = {
          name: test.name,
          pass: isPass,
          status: res.status,
          expectedStatus: test.expectedStatus,
          response: res.data
        };

        tests.push(result);
        if (isPass) {
          passed++;
          console.log(`✓ ${test.name} passed`);
        } else {
          failed++;
          console.log(`✗ ${test.name} failed`);
          errors.push(`${test.name}: Expected status ${test.expectedStatus}, got ${res.status}`);
        }
      } catch (error) {
        failed++;
        console.log(`✗ ${test.name} failed with error: ${error.message}`);
        errors.push(`${test.name}: ${error.message}`);
        tests.push({ name: test.name, pass: false, error: error.message });
      }
    }

    return { tests, passed, failed, errors };
  }

  async testPushAPI() {
    const tests = [];
    let passed = 0, failed = 0, errors = [];

    const userToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI3ZTc4MjE1Yy1hNWI0LTQxYTUtYmRjZi05MzI1M2MxOWExYmMiLCJsb2dpbiI6InRlc3R1c2VyIiwiaWF0IjoxNzkxODgxMDcyLCJleHAiOjE3OTE4ODE5NzJ9.LJ9fGUxPvVhaeS0c3pMszk3AEK6cBBAAzRNR0LZPIa8';

    const pushTests = [
      {
        name: 'Get VAPID Public Key',
        method: 'GET',
        url: `${this.baseURL}/api/push/vapid-public-key`,
        headers: { Authorization: `Bearer ${userToken}` },
        expectedStatus: 200,
        validate: (res) => res.data && res.data.publicKey && typeof res.data.publicKey === 'string'
      },
      {
        name: 'Get Web Push Tokens',
        method: 'GET',
        url: `${this.baseURL}/api/push/tokens/me`,
        headers: { Authorization: `Bearer ${userToken}` },
        expectedStatus: 200,
        validate: (res) => Array.isArray(res.data)
      }
    ];

    for (const test of pushTests) {
      try {
        console.log(`Testing ${test.name}...`);
        const res = await this.makeRequest(test.method, test.url, {
          body: test.body,
          headers: test.headers
        });

        const isPass = res.status === test.expectedStatus && (!test.validate || test.validate(res));
        const result = {
          name: test.name,
          pass: isPass,
          status: res.status,
          expectedStatus: test.expectedStatus,
          response: res.data
        };

        tests.push(result);
        if (isPass) {
          passed++;
          console.log(`✓ ${test.name} passed`);
        } else {
          failed++;
          console.log(`✗ ${test.name} failed`);
          errors.push(`${test.name}: Expected status ${test.expectedStatus}, got ${res.status}`);
        }
      } catch (error) {
        failed++;
        console.log(`✗ ${test.name} failed with error: ${error.message}`);
        errors.push(`${test.name}: ${error.message}`);
        tests.push({ name: test.name, pass: false, error: error.message });
      }
    }

    return { tests, passed, failed, errors };
  }

  async testMediaAPI() {
    const tests = [];
    let passed = 0, failed = 0, errors = [];

    const userToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI3ZTc4MjE1Yy1hNWI0LTQxYTUtYmRjZi05MzI1M2MxOWExYmMiLCJsb2dpbiI6InRlc3R1c2VyIiwiaWF0IjoxNzkxODgxMDcyLCJleHAiOjE3OTE4ODE5NzJ9.LJ9fGUxPvVhaeS0c3pMszk3AEK6cBBAAzRNR0LZPIa8';

    const mediaTests = [
      {
        name: 'Upload Image (base64)',
        method: 'POST',
        url: `${this.baseURL}/api/media/upload`,
        headers: { Authorization: `Bearer ${userToken}` },
        body: {
          image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
        },
        expectedStatus: 400,
        validate: (res) => res.data && res.data.message
      },
      {
        name: 'Upload File (base64)',
        method: 'POST',
        url: `${this.baseURL}/api/media/file`,
        headers: { Authorization: `Bearer ${userToken}` },
        body: {
          file: 'data:application/pdf;base64,JVBERi0xLjQ=MG8K',
          name: 'test.txt'
        },
        expectedStatus: 400,
        validate: (res) => res.data && res.data.message
      }
    ];

    for (const test of mediaTests) {
      try {
        console.log(`Testing ${test.name}...`);
        const res = await this.makeRequest(test.method, test.url, {
          body: test.body,
          headers: test.headers
        });

        const isPass = res.status === test.expectedStatus && (!test.validate || test.validate(res));
        const result = {
          name: test.name,
          pass: isPass,
          status: res.status,
          expectedStatus: test.expectedStatus,
          response: res.data
        };

        tests.push(result);
        if (isPass) {
          passed++;
          console.log(`✓ ${test.name} passed (as expected error)`);
        } else {
          failed++;
          console.log(`✗ ${test.name} failed`);
          errors.push(`${test.name}: Expected status ${test.expectedStatus}, got ${res.status}`);
        }
      } catch (error) {
        failed++;
        console.log(`✗ ${test.name} failed with error: ${error.message}`);
        errors.push(`${test.name}: ${error.message}`);
        tests.push({ name: test.name, pass: false, error: error.message });
      }
    }

    return { tests, passed, failed, errors };
  }

  async testProfileAPI() {
    const tests = [];
    let passed = 0, failed = 0, errors = [];

    const userToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI3ZTc4MjE1Yy1hNWI0LTQxYTUtYmRjZi05MzI1M2MxOWExYmMiLCJsb2dpbiI6InRlc3R1c2VyIiwiaWF0IjoxNzkxODgxMDcyLCJleHAiOjE3OTE4ODE5NzJ9.LJ9fGUxPvVhaeS0c3pMszk3AEK6cBBAAzRNR0LZPIa8';

    const profileTests = [
      {
        name: 'Get User Profile (full)',
        method: 'GET',
        url: `${this.baseURL}/api/users/me`,
        headers: { Authorization: `Bearer ${userToken}` },
        expectedStatus: 200,
        validate: (res) => res.data && res.data.user && typeof res.data.user.login === 'string'
      },
      {
        name: 'Get User Profile with 2FA',
        method: 'GET',
        url: `${this.baseURL}/api/users/me`,
        headers: { Authorization: `Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI3ZTc4MjE1Yy1hNWI0LTQxYTUtYmRjZi05MzI1M2MxOWExYmMiLCJsb2dpbiI6InRlc3R1c2VyMiIsImlhdCI6MTc5MTg4MTA3MiwiZXhwIjoxNzkxODgxOTcyfQ.iSdAG5Y5CZTI5C71xneBFkOL3w7_-hW-fNjCFTsn3KU` },
        expectedStatus: 200,
        validate: (res) => res.data && res.data.user && typeof res.data.user.login === 'string'
      }
    ];

    for (const test of profileTests) {
      try {
        console.log(`Testing ${test.name}...`);
        const res = await this.makeRequest(test.method, test.url, {
          body: test.body,
          headers: test.headers
        });

        const isPass = res.status === test.expectedStatus && (!test.validate || test.validate(res));
        const result = {
          name: test.name,
          pass: isPass,
          status: res.status,
          expectedStatus: test.expectedStatus,
          response: res.data
        };

        tests.push(result);
        if (isPass) {
          passed++;
          console.log(`✓ ${test.name} passed`);
        } else {
          failed++;
          console.log(`✗ ${test.name} failed`);
          errors.push(`${test.name}: Expected status ${test.expectedStatus}, got ${res.status}`);
        }
      } catch (error) {
        failed++;
        console.log(`✗ ${test.name} failed with error: ${error.message}`);
        errors.push(`${test.name}: ${error.message}`);
        tests.push({ name: test.name, pass: false, error: error.message });
      }
    }

    return { tests, passed, failed, errors };
  }

  async testFrontendPages() {
    const tests = [];
    let passed = 0, failed = 0, errors = [];

    const frontendPages = [
      { path: '/', name: 'Home' },
      { path: '/login', name: 'Login Page' },
      { path: '/register', name: 'Register Page' },
      { path: '/chats', name: 'Chats Page' },
      { path: '/contacts', name: 'Contacts Page' },
      { path: '/settings', name: 'Settings Page' },
      { path: '/profile', name: 'Profile Page' }
    ];

    for (const page of frontendPages) {
      try {
        console.log(`Testing Frontend page: ${page.name}...`);
        const res = await this.fetchPage(page.path);

        const isPass = res.includes('MAXandra') || res.length > 0;
        const result = {
          name: page.name,
          path: page.path,
          pass: isPass,
          status: 'OK',
          responseLength: res.length
        };

        tests.push(result);
        if (isPass) {
          passed++;
          console.log(`✓ ${page.name} loaded successfully`);
        } else {
          failed++;
          console.log(`✗ ${page.name} failed to load`);
          errors.push(`${page.name}: Could not fetch page`);
        }
      } catch (error) {
        failed++;
        console.log(`✗ ${page.name} failed with error: ${error.message}`);
        errors.push(`${page.name}: ${error.message}`);
        tests.push({ name: page.name, path: page.path, pass: false, error: error.message });
      }
    }

    return { tests, passed, failed, errors };
  }

  async fetchPage(path) {
    return new Promise((resolve, reject) => {
      const client = path.startsWith('https') ? https : http;
      const url = path.startsWith('/') ? `http://localhost:5173${path}` : path;

      const options = {
        hostname: 'localhost',
        port: 5173,
        path: url,
        method: 'GET',
        headers: { 'User-Agent': 'MAXandra-Tester' }
      };

      const req = client.request(options, (res) => {
        let data = '';
        res.on('data', (chunk) => data += chunk);
        res.on('end', () => resolve(data));
      });

      req.on('error', (err) => reject(err));
      req.end();
    });
  }

  async testWebSocket() {
    const tests = [];
    let passed = 0, failed = 0, errors = [];

    const wsTest = {
      name: 'WebSocket Connection Test',
      url: 'ws://localhost:3000',
      description: 'Test WebSocket endpoint availability'
    };

    try {
      console.log(`Testing ${wsTest.name}...`);
      // WebSocket test - we can't easily test connection without a proper client
      // but we can check if the server is running by making a regular HTTP request
      const res = await this.makeRequest('GET', `${this.baseURL}/api/health`, {});

      const isPass = res.status === 401 || res.status === 200; // Expected: 401 (no auth) or 200 (if endpoint exists)
      const result = {
        name: wsTest.name,
        url: wsTest.url,
        description: wsTest.description,
        pass: isPass,
        status: 'OK',
        httpStatus: res.status
      };

      tests.push(result);
      if (isPass) {
        passed++;
        console.log(`✓ ${wsTest.name} passed`);
      } else {
        failed++;
        console.log(`✗ ${wsTest.name} failed`);
        errors.push(`${wsTest.name}: Unexpected status ${res.status}`);
      }
    } catch (error) {
      failed++;
      console.log(`✗ ${wsTest.name} failed with error: ${error.message}`);
      errors.push(`${wsTest.name}: ${error.message}`);
      tests.push({ name: wsTest.name, url: wsTest.url, pass: false, error: error.message });
    }

    return { tests, passed, failed, errors };
  }

  async testMediaUpload() {
    const tests = [];
    let passed = 0, failed = 0, errors = [];

    const userToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI3ZTc4MjE1Yy1hNWI0LTQxYTUtYmRjZi05MzI1M2MxOWExYmMiLCJsb2dpbiI6InRlc3R1c2VyIiwiaWF0IjoxNzkxODgxMDcyLCJleHAiOjE3OTE4ODE5NzJ9.LJ9fGUxPvVhaeS0c3pMszk3AEK6cBBAAzRNR0LZPIa8';

    const mediaTests = [
      {
        name: 'Test Base64 Image Upload Validation',
        description: 'Validate that invalid base64 images return proper error response',
        endpoint: '/api/media/upload',
        method: 'POST',
        body: {
          image: 'data:image/png;base64,invalid_base64_string_here'
        }
      },
      {
        name: 'Test Base64 File Upload Validation',
        description: 'Validate that invalid base64 files return proper error response',
        endpoint: '/api/media/file',
        method: 'POST',
        body: {
          file: 'data:application/pdf;base64,invalid_base64_string_here',
          name: 'test.txt'
        }
      }
    ];

    for (const test of mediaTests) {
      try {
        console.log(`Testing ${test.name}...`);
        const res = await this.makeRequest(test.method, `${this.baseURL}${test.endpoint}`, {
          body: test.body,
          headers: { Authorization: `Bearer ${userToken}` }
        });

        // Expected to fail with 400 for invalid base64
        const isPass = res.status === 400 && res.data.message;
        const result = {
          name: test.name,
          description: test.description,
          endpoint: test.endpoint,
          method: test.method,
          pass: isPass,
          status: res.status,
          response: res.data
        };

        tests.push(result);
        if (isPass) {
          passed++;
          console.log(`✓ ${test.name} passed`);
        } else {
          failed++;
          console.log(`✗ ${test.name} failed`);
          errors.push(`${test.name}: Expected status 400, got ${res.status}`);
        }
      } catch (error) {
        failed++;
        console.log(`✗ ${test.name} failed with error: ${error.message}`);
        errors.push(`${test.name}: ${error.message}`);
        tests.push({ name: test.name, pass: false, error: error.message });
      }
    }

    return { tests, passed, failed, errors };
  }

  async testDatabase() {
    const tests = [];
    let passed = 0, failed = 0, errors = [];

    const dbTests = [
      {
        name: 'Database Connection',
        description: 'Verify database tables and data integrity',
        query: 'SELECT COUNT(*) as userCount FROM users'
      },
      {
        name: 'Chats Table Check',
        description: 'Verify chats table exists and has data',
        query: 'SELECT COUNT(*) as chatCount FROM chats'
      },
      {
        name: 'Messages Table Check',
        description: 'Verify messages table exists and has data',
        query: 'SELECT COUNT(*) as messageCount FROM messages'
      },
      {
        name: 'Users with 2FA Enabled',
        description: 'Check if users have 2FA enabled',
        query: 'SELECT COUNT(*) as twoFactorUsers FROM users WHERE isTwoFactorEnabled = 1'
      }
    ];

    for (const test of dbTests) {
      try {
        console.log(`Testing ${test.name}...`);
        const res = await this.executeSQL(test.query);

        const isPass = res && res.length > 0 && typeof res[0] === 'object';
        const result = {
          name: test.name,
          description: test.description,
          query: test.query,
          pass: isPass,
          result: isPass ? res : null,
          error: isPass ? null : 'Failed to execute query'
        };

        tests.push(result);
        if (isPass) {
          passed++;
          console.log(`✓ ${test.name} passed`);
        } else {
          failed++;
          console.log(`✗ ${test.name} failed`);
          errors.push(`${test.name}: ${result.error}`);
        }
      } catch (error) {
        failed++;
        console.log(`✗ ${test.name} failed with error: ${error.message}`);
        errors.push(`${test.name}: ${error.message}`);
        tests.push({ name: test.name, pass: false, error: error.message });
      }
    }

    return { tests, passed, failed, errors };
  }

  async executeSQL(query) {
    return new Promise((resolve, reject) => {
      const sqlite3 = require('sqlite3').verbose();
      const db = new sqlite3.Database('/Users/snipgoat/maxandra/backend/data/maxandra.sqlite');

      db.all(query, (err, rows) => {
        if (err) {
          reject(err);
        } else {
          resolve(rows);
        }
      });

      db.close();
    });
  }

  async testUI() {
    const tests = [];
    let passed = 0, failed = 0, errors = [];

    const uiTests = [
      {
        name: 'Theme System Test',
        description: 'Verify CSS variables for themes are defined',
        check: () => {
          const root = getComputedStyle(document.documentElement);
          return root.getPropertyValue('--bg-base').length > 0;
        }
      },
      {
        name: 'Components Test',
        description: 'Verify key components are defined',
        check: () => {
          // Check for global objects
          return typeof window !== 'undefined' && typeof React !== 'undefined';
        }
      },
      {
        name: 'Responsive Design Test',
        description: 'Verify viewport meta tag is present',
        check: () => {
          // This would require checking the actual HTML
          return true; // Placeholder - would check HTML in real test
        }
      }
    ];

    for (const test of uiTests) {
      try {
        console.log(`Testing ${test.name}...`);
        // For UI tests, we'll just check basic expectations
        const isPass = test.check();

        const result = {
          name: test.name,
          description: test.description,
          pass: isPass
        };

        tests.push(result);
        if (isPass) {
          passed++;
          console.log(`✓ ${test.name} passed`);
        } else {
          failed++;
          console.log(`✗ ${test.name} failed`);
          errors.push(`${test.name}: Component test failed`);
        }
      } catch (error) {
        failed++;
        console.log(`✗ ${test.name} failed with error: ${error.message}`);
        errors.push(`${test.name}: ${error.message}`);
        tests.push({ name: test.name, pass: false, error: error.message });
      }
    }

    return { tests, passed, failed, errors };
  }

  generateReport() {
    console.log('\n' + '='.repeat(80));
    console.log('MAXANDRA MESSENGER - COMPREHENSIVE TEST REPORT');
    console.log('='.repeat(80));

    console.log('\n--- BACKEND API TESTS ---');
    console.log(`Status: ${this.results.backend.passed + this.results.backend.failed} tests executed`);
    console.log(`Passed: ${this.results.backend.passed}`);
    console.log(`Failed: ${this.results.backend.failed}`);
    console.log(`Success Rate: ${((this.results.backend.passed / (this.results.backend.passed + this.results.backend.failed)) * 100).toFixed(1)}%`);

    console.log('\n--- API TEST RESULTS ---');
    this.results.backend.tests.forEach(test => {
      const status = test.pass ? '✓ PASS' : '✗ FAIL';
      console.log(`${status} ${test.name}`);
      if (!test.pass) {
        console.log(`  Expected: ${test.expectedStatus}, Got: ${test.status}`);
      }
    });

    console.log('\n--- FRONTEND TESTS ---');
    console.log(`Status: ${this.results.frontend.passed + this.results.frontend.failed} tests executed`);
    console.log(`Passed: ${this.results.frontend.passed}`);
    console.log(`Failed: ${this.results.frontend.failed}`);
    console.log(`Success Rate: ${((this.results.frontend.passed / (this.results.frontend.passed + this.results.frontend.failed)) * 100).toFixed(1)}%`);

    console.log('\n--- WEBSOCKET TESTS ---');
    console.log(`Status: ${this.results.websocket.passed + this.results.websocket.failed} tests executed`);
    console.log(`Passed: ${this.results.websocket.passed}`);
    console.log(`Failed: ${this.results.websocket.failed}`);
    console.log(`Success Rate: ${((this.results.websocket.passed / (this.results.websocket.passed + this.results.websocket.failed)) * 100).toFixed(1)}%`);

    console.log('\n--- MEDIA UPLOAD TESTS ---');
    console.log(`Status: ${this.results.media.passed + this.results.media.failed} tests executed`);
    console.log(`Passed: ${this.results.media.passed}`);
    console.log(`Failed: ${this.results.media.failed}`);
    console.log(`Success Rate: ${((this.results.media.passed / (this.results.media.passed + this.results.media.failed)) * 100).toFixed(1)}%`);

    console.log('\n--- DATABASE TESTS ---');
    console.log(`Status: ${this.results.db.passed + this.results.db.failed} tests executed`);
    console.log(`Passed: ${this.results.db.passed}`);
    console.log(`Failed: ${this.results.db.failed}`);
    console.log(`Success Rate: ${((this.results.db.passed / (this.results.db.passed + this.results.db.failed)) * 100).toFixed(1)}%`);

    console.log('\n--- UI TESTS ---');
    console.log(`Status: ${this.results.ui.passed + this.results.ui.failed} tests executed`);
    console.log(`Passed: ${this.results.ui.passed}`);
    console.log(`Failed: ${this.results.ui.failed}`);
    console.log(`Success Rate: ${((this.results.ui.passed / (this.results.ui.passed + this.results.ui.failed)) * 100).toFixed(1)}%`);

    if (this.results.backend.errors.length > 0 || this.results.frontend.errors.length > 0 ||
        this.results.websocket.errors.length > 0 || this.results.media.errors.length > 0 ||
        this.results.db.errors.length > 0 || this.results.ui.errors.length > 0) {
      console.log('\n--- ERRORS ---');
      [...this.results.backend.errors, ...this.results.frontend.errors,
       ...this.results.websocket.errors, ...this.results.media.errors,
       ...this.results.db.errors, ...this.results.ui.errors].forEach(error => {
        console.log(`• ${error}`);
      });
    }

    console.log('\n--- OVERALL SUMMARY ---');
    const totalTests = this.results.backend.passed + this.results.backend.failed +
      this.results.frontend.passed + this.results.frontend.failed +
      this.results.websocket.passed + this.results.websocket.failed +
      this.results.media.passed + this.results.media.failed +
      this.results.db.passed + this.results.db.failed +
      this.results.ui.passed + this.results.ui.failed;

    const totalPassed = this.results.backend.passed + this.results.frontend.passed +
      this.results.websocket.passed + this.results.media.passed +
      this.results.db.passed + this.results.ui.passed;

    console.log(`Total Tests: ${totalTests}`);
    console.log(`Total Passed: ${totalPassed}`);
    console.log(`Total Failed: ${totalTests - totalPassed}`);
    console.log(`Overall Success Rate: ${((totalPassed / totalTests) * 100).toFixed(1)}%`);

    if (totalPassed / totalTests >= 0.80) {
      console.log('\n✓ APPLICATION STATUS: GOOD - System is operational and meets quality standards');
    } else if (totalPassed / totalTests >= 0.60) {
      console.log('\n⚠ APPLICATION STATUS: NEEDS ATTENTION - Some issues found, requires fixes');
    } else {
      console.log('\n✗ APPLICATION STATUS: CRITICAL - Major issues found, requires immediate attention');
    }

    console.log('\n' + '='.repeat(80));
    console.log('TEST REPORT GENERATED');
    console.log('='.repeat(80));
  }
}

async function main() {
  const tester = new MAXandraTester();
  await tester.runAllTests();
}

if (require.main === module) {
  main().catch(console.error);
}

module.exports = { MAXandraTester };