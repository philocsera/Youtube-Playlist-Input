export function extractVideoIdFromUrl(input) {
  if (!input) return null;
  try {
    // 공백 포함 가능: 선택 텍스트에서 URL만 뽑기
    const matchUrl = input.match(/https?:\/\/[^\s]+/);
    const urlStr = matchUrl ? matchUrl[0] : input;
    const url = new URL(urlStr);

    // youtu.be/VIDEOID
    if (url.hostname.includes('youtu.be')) {
      return url.pathname.replace('/', '').split('?')[0] || null;
    }

    // youtube.com/watch?v=VIDEOID
    if (url.searchParams.has('v')) {
      return url.searchParams.get('v');
    }

    // shorts 형태
    if (url.pathname.startsWith('/shorts/')) {
      return url.pathname.split('/')[2] || null;
    }

    // embed 형태
    if (url.pathname.startsWith('/embed/')) {
      return url.pathname.split('/')[2] || null;
    }

    return null;
  } catch {
    return null;
  }
}
