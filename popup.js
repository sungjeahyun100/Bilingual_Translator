document.addEventListener('DOMContentLoaded', function() {
  const translateBtn = document.getElementById('translateBtn');
  const resetBtn = document.getElementById('resetBtn');
  const targetLang = document.getElementById('targetLang');
  const displayMode = document.getElementById('displayMode');
  const translationUnit = document.getElementById('translationUnit');
  const apiProvider = document.getElementById('apiProvider');
  const status = document.getElementById('status');

  // 저장된 설정 불러오기
  chrome.storage.sync.get(['targetLang', 'displayMode', 'translationUnit', 'apiProvider'], function(result) {
    if (result.targetLang) {
      targetLang.value = result.targetLang;
    }
    if (result.displayMode) {
      displayMode.value = result.displayMode;
    }
    if (result.translationUnit) {
      translationUnit.value = result.translationUnit;
    }
    if (result.apiProvider) {
      apiProvider.value = result.apiProvider;
    }
  });

  // 설정 저장
  targetLang.addEventListener('change', function() {
    chrome.storage.sync.set({ targetLang: targetLang.value });
  });

  displayMode.addEventListener('change', function() {
    chrome.storage.sync.set({ displayMode: displayMode.value });
  });

  translationUnit.addEventListener('change', function() {
    chrome.storage.sync.set({ translationUnit: translationUnit.value });
  });

  apiProvider.addEventListener('change', function() {
    chrome.storage.sync.set({ apiProvider: apiProvider.value });
  });

  // 번역 시작
  translateBtn.addEventListener('click', async function() {
    const settings = {
      targetLang: targetLang.value,
      displayMode: displayMode.value,
      translationUnit: translationUnit.value,
      apiProvider: apiProvider.value,
      action: 'translate'
    };

    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      
      chrome.tabs.sendMessage(tab.id, settings, function(response) {
        if (chrome.runtime.lastError) {
          showStatus('오류: ' + chrome.runtime.lastError.message, 'error');
        } else if (response && response.success) {
          showStatus('번역이 완료되었습니다!', 'success');
        } else {
          showStatus('번역 중 오류가 발생했습니다.', 'error');
        }
      });
    } catch (error) {
      showStatus('오류: ' + error.message, 'error');
    }
  });

  // 원본으로 복구
  resetBtn.addEventListener('click', async function() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      
      chrome.tabs.sendMessage(tab.id, { action: 'reset' }, function(response) {
        if (chrome.runtime.lastError) {
          showStatus('오류: ' + chrome.runtime.lastError.message, 'error');
        } else if (response && response.success) {
          showStatus('원본으로 복구되었습니다!', 'success');
        } else {
          showStatus('복구 중 오류가 발생했습니다.', 'error');
        }
      });
    } catch (error) {
      showStatus('오류: ' + error.message, 'error');
    }
  });

  function showStatus(message, type) {
    status.textContent = message;
    status.className = 'status ' + type;
    setTimeout(() => {
      status.className = 'status';
    }, 3000);
  }
});
