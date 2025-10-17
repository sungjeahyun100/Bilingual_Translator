// 백그라운드 서비스 워커
chrome.runtime.onInstalled.addListener(() => {
  console.log('Bilingual Translator 익스텐션이 설치되었습니다.');
  
  // 기본 설정 저장 (Google을 기본으로)
  chrome.storage.sync.set({
    targetLang: 'ko',
    displayMode: 'inline',
    translationUnit: 'paragraph',
    apiProvider: 'google'  // MyMemory 대신 Google을 기본으로
  });
});

// 메시지 처리 (필요시 확장 가능)
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'getSettings') {
    chrome.storage.sync.get(['targetLang', 'displayMode'], (result) => {
      sendResponse(result);
    });
    return true;
  }
});
