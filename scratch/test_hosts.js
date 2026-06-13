

const PATH = '/wefeed-h5api-bff/home?host=moviebox.ph';
const domains = [
  'https://h5-api.aoneroom.com',
  'https://h5-api3.aoneroom.com',
  'https://h5-api4.aoneroom.com',
  'https://h5-api5.aoneroom.com',
  'https://h5-api6.aoneroom.com',
  'https://api.inmoviebox.com',
  'https://api4.aoneroom.com',
  'https://api3.aoneroom.com',
  'https://api6.aoneroom.com',
  'https://api5.aoneroom.com'
];

async function test() {
  for (const domain of domains) {
    const url = `${domain}${PATH}`;
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
          'Accept': 'application/json',
        }
      });
      console.log(`Host: ${domain} | Status: ${res.status}`);
      if (res.ok) {
        const json = await res.json();
        console.log(`  -> SUCCESS! code: ${json.code}`);
      } else {
        const text = await res.text();
        console.log(`  -> FAILED: ${text.slice(0, 100)}`);
      }
    } catch (e) {
      console.log(`Host: ${domain} | Error: ${e.message}`);
    }
  }
}

test();
