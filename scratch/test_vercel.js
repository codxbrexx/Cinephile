async function checkVercel() {
  const url = 'https://cinephile1.vercel.app/api/moviebox?action=home';
  console.log('Fetching Vercel:', url);
  try {
    const res = await fetch(url);
    console.log('Status:', res.status);
    const text = await res.text();
    console.log('Body:', text);
  } catch (e) {
    console.error('Error:', e);
  }
}

checkVercel();
