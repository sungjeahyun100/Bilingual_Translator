// 번역 상태 관리
let originalContent = new Map();
let isTranslated = false;
let preferredAPI = 'google'; // 기본 API를 Google로 변경 (MyMemory는 일일 제한이 있음)

// 메시지 리스너
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'translate') {
    // API 설정
    if (request.apiProvider) {
      preferredAPI = request.apiProvider;
    }
    
    translatePage(request.targetLang, request.displayMode, request.translationUnit || 'paragraph')
      .then(() => sendResponse({ success: true }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true; // 비동기 응답을 위해 true 반환
  } else if (request.action === 'reset') {
    resetPage();
    sendResponse({ success: true });
    return true;
  }
});

// 페이지 번역 함수
async function translatePage(targetLang, displayMode, translationUnit = 'paragraph') {
  if (isTranslated) {
    alert('이미 번역된 페이지입니다. 원본으로 복구 후 다시 시도하세요.');
    return;
  }

  // 번역할 요소들을 수집 (문장 단위로 처리)
  const elements = getTranslatableElements(document.body);
  const totalElements = elements.length;
  
  if (totalElements === 0) {
    alert('번역할 텍스트를 찾을 수 없습니다.');
    return;
  }
  
  let processedCount = 0;
  
  for (const element of elements) {
    try {
      // 요소의 전체 텍스트를 가져옴
      const originalHTML = element.innerHTML;
      const originalText = element.textContent.trim();
      
      // 빈 텍스트나 너무 짧은 텍스트는 건너뛰기
      if (!originalText || originalText.length < 3) {
        processedCount++;
        continue;
      }
      
      // 숫자나 특수문자만 있는 경우 건너뛰기
      if (/^[\d\s\p{P}]+$/u.test(originalText)) {
        processedCount++;
        continue;
      }
      
      // 코드나 주석인 경우 건너뛰기
      if (isCodeOrComment(originalText)) {
        processedCount++;
        continue;
      }
      
      // 이미 번역된 요소는 건너뛰기
      if (element.classList.contains('bilingual-translated-element')) {
        processedCount++;
        continue;
      }
      
      // 원본 저장
      if (!originalContent.has(element)) {
        originalContent.set(element, originalHTML);
      }
      
      // 번역 단위에 따라 처리
      if (translationUnit === 'paragraph') {
        await translateElementAsWhole(element, targetLang, displayMode);
      } else {
        await translateElementBySentences(element, targetLang, displayMode);
      }
      
      processedCount++;
      
      // 진행률 업데이트 (메시지 전송)
      const progress = Math.round((processedCount / totalElements) * 100);
      chrome.runtime.sendMessage({
        action: 'updateProgress',
        progress: progress,
        current: processedCount,
        total: totalElements
      });
      
    } catch (error) {
      console.error('번역 오류:', error);
      processedCount++;
    }
  }
  
  isTranslated = true;
}

// 번역 가능한 요소들 수집 (문장 단위 처리를 위해)
function getTranslatableElements(root) {
  const elements = [];
  // 블록 레벨 요소만 선택 (인라인 요소는 제외)
  const selector = 'p, h1, h2, h3, h4, h5, h6, li, td, th, blockquote, figcaption, article, section';
  
  const candidates = root.querySelectorAll(selector);
  
  for (const element of candidates) {
    // 제외할 태그들
    const tagName = element.tagName.toLowerCase();
    if (['script', 'style', 'noscript', 'iframe', 'object', 'svg', 'code', 'pre', 'math'].includes(tagName)) {
      continue;
    }
    
    // 숨겨진 요소 제외 (display: none, visibility: hidden 등)
    const style = window.getComputedStyle(element);
    if (style.display === 'none' || 
        style.visibility === 'hidden' || 
        style.opacity === '0' ||
        element.offsetParent === null) {
      console.log(`숨겨진 요소 제외: ${element.textContent.substring(0, 30)}...`);
      continue;
    }
    
    // 주석이나 코드 블록 관련 클래스 제외
    const className = element.className || '';
    if (typeof className === 'string' && 
        (className.includes('comment') || 
         className.includes('code') || 
         className.includes('highlight') ||
         className.includes('syntax') ||
         className.includes('math') ||
         className.includes('latex') ||
         className.includes('katex') ||
         className.includes('mathjax'))) {
      continue;
    }
    
    // 이미 번역된 요소는 제외
    if (element.classList.contains('bilingual-translation') || 
        element.classList.contains('bilingual-translated-element')) {
      continue;
    }
    
    // 자식에 블록 요소가 있으면 건너뛰기 (부모 요소는 번역하지 않음)
    const hasBlockChildren = element.querySelector(selector);
    if (hasBlockChildren) {
      continue;
    }
    
    const text = element.textContent.trim();
    // 충분한 길이의 텍스트가 있는 경우만
    if (text.length >= 5) {
      // 코드나 기술적인 내용은 제외
      if (!isCodeOrComment(text)) {
        elements.push(element);
      } else {
        console.log(`코드/주석으로 판정하여 제외: ${text.substring(0, 50)}...`);
      }
    }
  }
  
  return elements;
}

// 코드나 주석인지 확인
function isCodeOrComment(text) {
  // 너무 짧으면 체크하지 않음
  if (text.length < 10) return false;
  
  // LaTeX 수식이 포함된 경우 (명확한 경우만)
  if (text.match(/\\\w+\{/) || text.match(/\$\$[\s\S]+\$\$/)) {
    return true;
  }
  
  // 프로그래밍 언어 키워드나 패턴 확인 (문장 시작만)
  const codePatterns = [
    /^\/\//,                    // // 주석으로 시작
    /^\/\*/,                    // /* 주석으로 시작
    /^\*\//,                    // */ 주석으로 시작
    /^#\s*[a-zA-Z]/,            // # 주석 (Python, Ruby 등)
    /^<!--/,                    // <!-- HTML 주석
    /^function\s+\w+\s*\(/,     // function 선언
    /^const\s+\w+\s*=/,         // const 선언
    /^let\s+\w+\s*=/,           // let 선언
    /^var\s+\w+\s*=/,           // var 선언
    /^import\s+\{/,             // import 문
    /^export\s+(default|const|function)/, // export 문
    /^class\s+\w+\s*\{/,        // class 선언
    /^def\s+\w+\s*\(/,          // def (Python)
    /^\$\s*[a-zA-Z][\w-]*\s+/,  // $ 명령어
    /^>\s*[a-zA-Z]/,            // 쉘 프롬프트
  ];
  
  for (const pattern of codePatterns) {
    if (pattern.test(text)) {
      return true;
    }
  }
  
  // JSON 객체나 배열 패턴 (더 엄격하게)
  // 전체 텍스트가 JSON 형태인 경우만
  if (/^\s*\{[\s\S]*:\s*[\s\S]*\}\s*$/.test(text)) {
    return true;
  }
  if (/^\s*\[[\s\S]*,[\s\S]*\]\s*$/.test(text)) {
    return true;
  }
  
  // 코드 같은 특징 확인 (매우 많은 특수문자)
  const specialCharCount = (text.match(/[{}();[\]<>]/g) || []).length;
  const wordCount = text.split(/\s+/).filter(w => w.length > 0).length;
  
  // 특수문자가 단어 수의 50% 이상이면 코드로 간주 (30%에서 50%로 완화)
  // 그리고 최소 5개 이상의 특수문자가 있어야 함
  if (wordCount > 0 && specialCharCount >= 5 && specialCharCount / wordCount > 0.5) {
    return true;
  }
  
  return false;
}

// 요소 내의 순수 텍스트 노드들만 추출 (태그 사이의 텍스트)
function getTextNodes(element) {
  const textNodes = [];
  const walker = document.createTreeWalker(
    element,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode: function(node) {
        // 공백만 있는 노드는 제외
        if (node.textContent.trim().length === 0) {
          return NodeFilter.FILTER_REJECT;
        }
        // script, style 태그 내부는 제외
        const parent = node.parentElement;
        if (parent && ['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(parent.tagName)) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    }
  );
  
  let node;
  while (node = walker.nextNode()) {
    textNodes.push(node);
  }
  
  return textNodes;
}

// 텍스트 노드들을 번역 (HTML 구조 유지)
async function translateTextNodes(textNodes, targetLang, displayMode) {
  console.log(`  텍스트 노드 개별 번역 시작 (총 ${textNodes.length}개)`);
  
  for (let i = 0; i < textNodes.length; i++) {
    const node = textNodes[i];
    const text = node.textContent.trim();
    
    if (text.length < 3) continue; // 너무 짧은 텍스트는 건너뛰기
    
    console.log(`  노드 ${i + 1}/${textNodes.length}: ${text.substring(0, 50)}...`);
    
    try {
      const translated = await translateTextWithLatexProtection(text, targetLang);
      
      if (translated && translated !== text) {
        // 번역된 텍스트를 원래 위치에 삽입
        const span = document.createElement('span');
        span.className = 'bilingual-text-node';
        
        if (displayMode === 'inline') {
          span.innerHTML = `<span class="bilingual-original">${text}</span><br><span class="bilingual-translated">${translated}</span>`;
        } else if (displayMode === 'tooltip') {
          span.textContent = text;
          span.title = translated;
          span.className += ' bilingual-tooltip';
        } else if (displayMode === 'side') {
          span.innerHTML = `<span class="bilingual-original">${text}</span> <span class="bilingual-translated">(${translated})</span>`;
        }
        
        node.parentNode.replaceChild(span, node);
        console.log(`  ✅ 번역 완료`);
      }
      
      // API 과부하 방지
      await new Promise(resolve => setTimeout(resolve, 200));
      
    } catch (error) {
      console.error(`  ❌ 번역 실패:`, error.message);
    }
  }
}

// 요소 전체를 하나로 번역 (문단 단위)
