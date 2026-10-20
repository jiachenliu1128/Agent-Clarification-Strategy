export function ngrokArguments(port, fixedUrl = '') {
  const args = ['http', `http://127.0.0.1:${port}`, '--inspect=false', '--log=stdout', '--log-format=json'];
  if (fixedUrl.trim()) {
    let url;
    try { url = new URL(fixedUrl.trim()); } catch { throw new Error('NGROK_URL must be a full HTTPS URL from your ngrok Domains page.'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('NGROK_URL must be an HTTPS origin without a path, credentials, port, query, or fragment.');
    }
    args.push('--url', url.origin);
  }
  return args;
}
