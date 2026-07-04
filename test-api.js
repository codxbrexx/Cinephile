import handler from './api/cinephile.js';

process.env.CF_PROXIES = 'http://127.0.0.1:3001/';

async function getResourcesFallback(id) {
  const req = {
    method: 'GET',
    query: {
      action: 'resources',
      id: id,
      se: '0',
      ep: '0'
    },
    headers: {}
  };

  const res = {
    json(data) {
      console.log('RAW RESOURCES FALLBACK:', JSON.stringify(data, null, 2));
    },
    status(code) { return this; },
    setHeader() {}
  };

  // We want to inspect what raw API data was returned by the fallback SUBJECT_GET_PATH.
  // We can also call the apiRequest directly or let the handler execute it.
  await handler(req, res);
}

getResourcesFallback('1654274595068805784');
