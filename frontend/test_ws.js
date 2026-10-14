const { io } = require('socket.io-client');

const token = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJiMmUwYjM5Ny1iYzUzLTQzMzEtYTZhYi0xZmMzNTQ5YzVlMmYiLCJsb2dpbiI6InRlc3R1c2VyMTIzIiwiaWF0IjoxNzkxODk1NjY1LCJleHAiOjE3OTE4OTY1NjV9.YPEOXlJSohWcPgz85ZM8fW7QZdlD4A9wHpKqHWtYQV0";

const socket = io('http://localhost:3000/ws', {
  transports: ['websocket', 'polling'],
  auth: { token }
});

socket.on('connect', () => {
  console.log('Connected! Socket ID:', socket.id);
  
  // Test joining a chat
  socket.emit('chat:join', { chatId: '0016d7bd-7295-47f4-9057-88b43ec85f21' });
  console.log('Joined chat');
  
  // Test sending typing indicator
  socket.emit('typing:start', { chatId: '0016d7bd-7295-47f4-9057-88b43ec85f21' });
  console.log('Sent typing:start');
  
  setTimeout(() => {
    socket.emit('typing:stop', { chatId: '0016d7bd-7295-47f4-9057-88b43ec85f21' });
    console.log('Sent typing:stop');
    
    setTimeout(() => {
      socket.disconnect();
      console.log('Disconnected');
      process.exit(0);
    }, 1000);
  }, 1000);
});

socket.on('connect_error', (err) => {
  console.error('Connection error:', err.message);
  process.exit(1);
});

socket.on('disconnect', (reason) => {
  console.log('Disconnected:', reason);
});

socket.on('error', (err) => {
  console.error('Socket error:', err);
});

socket.on('presence', (data) => {
  console.log('Presence:', data);
});

socket.on('message:new', (data) => {
  console.log('New message:', data);
});

socket.on('chat:updated', (data) => {
  console.log('Chat updated:', data);
});

setTimeout(() => {
  console.error('Timeout - no connection');
  process.exit(1);
}, 10000);
