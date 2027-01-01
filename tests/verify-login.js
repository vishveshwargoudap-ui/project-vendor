const assert = require('node:assert/strict');
const { messages } = require('../config/login-email');

module.exports = async function verifyLogin(agent, email, destination = '/admin') {
  const page = await agent.get('/login/verify').expect(200);
  const _csrf = page.text.match(/name="_csrf" value="(\w+)"/)[1];
  const message = (await messages()).find(item => item.email === email);
  assert.ok(message);
  assert.match(message.demoCode, /^\d{6}$/);
  return agent.post('/login/verify').type('form').send({ _csrf, code: message.demoCode })
    .expect(303).expect('Location', destination);
};
