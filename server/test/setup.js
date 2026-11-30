// Loaded before every test file (see the "test" script): tests never need a real .env or HIS.
process.env.JWT_SECRET ||= 'test-only-secret';
process.env.MONGO_URI ||= 'mongodb://127.0.0.1:1/unused-in-tests';
