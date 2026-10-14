const { io } = require('socket.io-client');

const BASE_URL = 'http://localhost:3000';
const WS_PATH = '/ws/socket.io';

async function login() {
  return new Promise((resolve, reject) => {
    const http = require('http');
    const postData = JSON.stringify({ login: 'testuser123', password: 'testpass123' });
    const req = http.request({
      hostname: 'localhost',
      port: 3000,
      path: '/api/auth/login',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(postData) }
    }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        const json = JSON.parse(data);
        resolve(json.accessToken);
      });
    });
    req.on('error', reject);
    req.write(postData);
    req.end();
  });
}

async function runWebSocketTests() {
  console.log('=== WebSocket Tests ===\n');
  
  const token = await login();
  console.log('Got token:', token.substring(0, 20) + '...');
  
  // Test 1: Basic connection
  console.log('\n1. Testing basic connection...');
  await new Promise((resolve, reject) => {
    const socket = io(BASE_URL, { path: WS_PATH, transports: ['websocket', 'polling'], auth: { token } });
    socket.on('connect', () => {
      console.log('   ✓ Connected:', socket.id);
      socket.disconnect();
      resolve();
    });
    socket.on('connect_error', (err) => reject(err));
    setTimeout(() => reject(new Error('Timeout')), 10000);
  });
  
  // Test 2: Presence events
  console.log('\n2. Testing presence events...');
  await new Promise((resolve, reject) => {
    const socket = io(BASE_URL, { path: WS_PATH, transports: ['websocket', 'polling'], auth: { token } });
    socket.on('connect', () => {});
    socket.on('presence', (data) => {
      if (data.userId && data.online === true) {
        console.log('   ✓ Received presence:', data);
        socket.disconnect();
        resolve();
      }
    });
    socket.on('connect_error', (err) => reject(err));
    setTimeout(() => reject(new Error('Timeout')), 10000);
  });
  
  // Test 3: Chat join and typing
  console.log('\n3. Testing chat join and typing...');
  await new Promise((resolve, reject) => {
    const socket = io(BASE_URL, { path: WS_PATH, transports: ['websocket', 'polling'], auth: { token } });
    socket.on('connect', () => {
      socket.emit('chat:join', { chatId: '0016d7bd-7295-47f4-9057-88b43ec85f21' });
      socket.emit('typing:start', { chatId: '0016d7bd-7295-47f4-9057-88b43ec85f21' });
      console.log('   ✓ Sent typing:start');
      setTimeout(() => {
        socket.emit('typing:stop', { chatId: '0016d7bd-7295-47f4-9057-88b43ec85f21' });
        console.log('   ✓ Sent typing:stop');
        setTimeout(() => { socket.disconnect(); resolve(); }, 500);
      }, 500);
    });
    socket.on('connect_error', (err) => reject(err));
    setTimeout(() => reject(new Error('Timeout')), 10000);
  });
  
  // Test 4: Real-time message delivery
  console.log('\n4. Testing real-time message delivery...');
  await new Promise((resolve, reject) => {
    const socket = io(BASE_URL, { path: WS_PATH, transports: ['websocket', 'polling'], auth: { token } });
    socket.on('connect', async () => {
      socket.emit('chat:join', { chatId: '0016d7bd-7295-47f4-9057-88b43ec85f21' });
      
      // Send message via REST
      const http = require('http');
      const postData = JSON.stringify({ text: 'Real-time test message' });
      const req = http.request({
        hostname: 'localhost',
        port: 3000,
        path: '/api/chats/0016d7bd-7295-47f4-9057-88b43ec85f21/messages',
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(postData), 'Authorization': `Bearer ${token}` }
      }, (res) => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => { console.log('   ✓ Message sent via REST'); });
      });
      req.on('error', reject);
      req.write(postData);
      req.end();
    });
    
    socket.on('message:new', (data) => {
      console.log('   ✓ Received message:new via WebSocket:', data.message?.text);
      socket.disconnect();
      resolve();
    });
    
    socket.on('connect_error', (err) => reject(err));
    setTimeout(() => reject(new Error('Timeout waiting for message:new')), 10000);
  });
  
  console.log('\n=== All WebSocket Tests Passed ===');
}

runWebSocketTests().catch(err => {
  console.error('\n✗ WebSocket Test Failed:', err.message);
  process.exit(1);
});
