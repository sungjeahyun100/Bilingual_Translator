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
async function translateElementAsWhole(element, targetLang, displayMode) {
  const text = element.textContent.trim();
  
  if (!text || text.length === 0) return;
  
  // LaTeX나 수식이 포함된 경우 번역하지 않음
  if (text.includes('\\') || text.match(/\$.*\$/)) {
    console.log('LaTeX 또는 수식 감지, 번역 건너뛰기');
    return;
  }
  
  console.log(`=== 문단 번역 시작 (${text.length}자) ===`);
  console.log(`원문: ${text.substring(0, 100)}...`);
  
  // HTML 태그가 있는 경우 텍스트 노드만 추출해서 번역
  const textNodes = getTextNodes(element);
  
  if (textNodes.length > 1) {
    console.log(`  � ${textNodes.length}개의 텍스트 노드 발견, 개별 번역`);
    await translateTextNodes(textNodes, targetLang, displayMode);
    return;
  }
  
  // 단순 텍스트만 있는 경우 기존 방식 사용
  let translated;
  
  // 문장으로 분리 (문단 번역이지만 내부적으로는 문장별로 번역 후 합침)
  let sentences = splitIntoSentences(text);
  
  if (!sentences || sentences.length === 0) {
    console.warn('문장 분리 실패, 전체를 하나의 문장으로 처리');
    sentences = [text];
  }
  
  console.log(`총 ${sentences.length}개 문장으로 분리됨`);
  
  // 각 문장 번역 후 합치기
  const translatedSentences = [];
  let successCount = 0;
  let failCount = 0;
  
  for (let i = 0; i < sentences.length; i++) {
    const sentence = sentences[i];
    const trimmed = sentence.trim();
    
    if (trimmed.length === 0) {
      console.log(`문장 ${i + 1}: 빈 문장, 건너뛰기`);
      continue;
    }
    
    console.log(`\n문장 ${i + 1}/${sentences.length} (${trimmed.length}자):`);
    console.log(`  원문: ${trimmed.substring(0, 80)}${trimmed.length > 80 ? '...' : ''}`);
    
    try {
      // LaTeX 수식을 보호하면서 번역
      const trans = await translateTextWithLatexProtection(trimmed, targetLang);
      
      if (!trans || trans === trimmed) {
        console.warn(`  ⚠️ 번역 실패 또는 원문 반환`);
        translatedSentences.push(trimmed); // 원문이라도 추가
        failCount++;
      } else {
        console.log(`  ✅ 번역: ${trans.substring(0, 80)}${trans.length > 80 ? '...' : ''}`);
        translatedSentences.push(trans);
        successCount++;
      }
      
      // API 과부하 방지
      await new Promise(resolve => setTimeout(resolve, 200));
      
    } catch (error) {
      console.error(`  ❌ 예외 발생:`, error.message);
      translatedSentences.push(trimmed); // 오류 시에도 원문 추가
      failCount++;
    }
  }
  
  console.log(`\n=== 번역 완료: 성공 ${successCount}개, 실패 ${failCount}개 ===`);
  
  // 번역된 문장들을 공백으로 연결
  translated = translatedSentences.filter(s => s && s.length > 0).join(' ');
  
  console.log(`최종 번역문 길이: ${translated.length}자`);
  console.log(`최종 번역문: ${translated.substring(0, 100)}...`);
  
  if (translated.length === 0) {
    console.error('번역 결과가 비어있음!');
    return;
  }
  
  const translations = [{
    original: text,
    translated: translated
  }];
  
  // 번역 결과 적용
  applyElementTranslation(element, translations, displayMode);
  console.log('=== 문단 번역 적용 완료 ===\n');
}

// 요소를 문장 단위로 번역
async function translateElementBySentences(element, targetLang, displayMode) {
  const text = element.textContent.trim();
  
  // LaTeX나 수식이 포함된 경우 번역하지 않음
  if (text.includes('\\') || text.match(/\$.*\$/)) {
    return;
  }
  
  // 문장 분리 개선
  let sentences = splitIntoSentences(text);
  
  if (!sentences || sentences.length === 0) {
    sentences = [text];
  }
  
  // 각 문장 번역
  const translations = [];
  for (let i = 0; i < sentences.length; i++) {
    const sentence = sentences[i];
    const trimmed = sentence.trim();
    if (trimmed.length > 0) {
      console.log(`문장별 번역 중 (${i + 1}/${sentences.length}): ${trimmed.substring(0, 50)}...`);
      const translated = await translateText(trimmed, targetLang);
      
      if (translated === trimmed) {
        console.warn(`번역 실패: ${trimmed.substring(0, 50)}...`);
      }
      
      translations.push({
        original: trimmed,
        translated: translated
      });
      
      // API 과부하 방지를 위한 짧은 지연
      await new Promise(resolve => setTimeout(resolve, 150));
    }
  }
  
  // 번역 결과 적용
  applyElementTranslation(element, translations, displayMode);
}

// 텍스트를 문장으로 분리하는 함수
function splitIntoSentences(text) {
  const sentences = [];
  let currentPos = 0;
  
  // LaTeX 수식 위치 찾기
  const latexPatterns = [
    /\$\$[\s\S]*?\$\$/g,  // $$...$$
    /\$[^\$]+\$/g,        // $...$
    /\\\w+\{[^}]*\}/g,    // \command{...}
  ];
  
  const latexPositions = [];
  for (const pattern of latexPatterns) {
    let match;
    const regex = new RegExp(pattern);
    while ((match = regex.exec(text)) !== null) {
      latexPositions.push({ start: match.index, end: match.index + match[0].length });
    }
  }
  
  // LaTeX 위치 정렬
  latexPositions.sort((a, b) => a.start - b.start);
  
  // 문장 종료 기호 찾기 (., !, ?)
  const sentenceEndRegex = /[.!?]+/g;
  let match;
  
  while ((match = sentenceEndRegex.exec(text)) !== null) {
    const endPos = match.index + match[0].length;
    
    // LaTeX 수식 내부인지 확인
    const inLatex = latexPositions.some(pos => 
      match.index >= pos.start && match.index < pos.end
    );
    if (inLatex) {
      continue;
    }
    
    // 소수점 확인 (앞뒤가 숫자인 경우)
    const beforeChar = text[match.index - 1];
    const afterChar = text[endPos];
    
    if (match[0] === '.' && 
        beforeChar && /\d/.test(beforeChar) && 
        afterChar && /\d/.test(afterChar)) {
      // 소수점이므로 건너뛰기
      continue;
    }
    
    // 약어 확인 (예: Dr., Mr., etc., e.g., i.e.)
    const beforeText = text.substring(Math.max(0, match.index - 5), match.index + 1);
    if (match[0] === '.' && /\b[A-Za-z]\.$/.test(beforeText)) {
      // 약어일 가능성이 있으므로 건너뛰기
      continue;
    }
    
    // 다음 문자 확인
    const remaining = text.substring(endPos).trimStart();
    
    // 문장 끝 판별: 문자열 끝이거나, 공백 후 대문자로 시작
    if (remaining.length === 0 || /^[A-Z]/.test(remaining) || endPos >= text.length - 1) {
      // 실제 문장 끝
      const sentence = text.substring(currentPos, endPos).trim();
      if (sentence.length > 0) {
        sentences.push(sentence);
        currentPos = endPos;
      }
    }
  }
  
  // LaTeX 수식이 있으면 그 전까지를 문장으로 처리
  if (latexPositions.length > 0) {
    for (const latexPos of latexPositions) {
      if (latexPos.start > currentPos) {
        const beforeLatex = text.substring(currentPos, latexPos.start).trim();
        if (beforeLatex.length > 0) {
          // 이미 문장으로 추가되지 않았으면 추가
          if (!sentences.includes(beforeLatex)) {
            sentences.push(beforeLatex);
          }
        }
        currentPos = latexPos.end;
      }
    }
  }
  
  // 남은 텍스트 추가
  const remaining = text.substring(currentPos).trim();
  if (remaining.length > 0) {
    sentences.push(remaining);
  }
  
  // 디버깅: 분리된 문장 출력
  console.log(`문장 분리 완료: ${sentences.length}개 문장`);
  sentences.forEach((s, i) => {
    console.log(`  문장 ${i + 1}: ${s.substring(0, 50)}${s.length > 50 ? '...' : ''}`);
  });
  
  return sentences;
}

// 요소에 번역 적용
function applyElementTranslation(element, translations, displayMode) {
  if (translations.length === 0) return;
  
  element.classList.add('bilingual-translated-element');
  
  switch (displayMode) {
    case 'inline':
      // 원문과 번역문을 줄바꿈으로 구분
      element.innerHTML = '';
      translations.forEach((trans, index) => {
        const container = document.createElement('span');
        container.className = 'bilingual-sentence-pair';
        
        const originalSpan = document.createElement('span');
        originalSpan.className = 'bilingual-original';
        // HTML이 포함된 경우 innerHTML 사용
        if (trans.originalHTML) {
          originalSpan.innerHTML = trans.originalHTML;
        } else {
          originalSpan.textContent = trans.original;
        }
        
        const translatedSpan = document.createElement('span');
        translatedSpan.className = 'bilingual-translated';
        // HTML이 포함된 경우 innerHTML 사용
        if (trans.translatedHTML) {
          translatedSpan.innerHTML = trans.translatedHTML;
        } else {
          translatedSpan.textContent = trans.translated;
        }
        
        container.appendChild(originalSpan);
        container.appendChild(document.createElement('br'));
        container.appendChild(translatedSpan);
        
        element.appendChild(container);
        if (index < translations.length - 1) {
          element.appendChild(document.createTextNode(' '));
        }
      });
      break;
      
    case 'tooltip':
      // 원문 유지하고 툴팁으로 번역 표시
      element.title = translations.map(t => t.translated).join(' ');
      element.classList.add('bilingual-tooltip');
      break;
      
    case 'side':
      // 원문 옆에 번역문 표시
      element.innerHTML = '';
      translations.forEach((trans, index) => {
        const container = document.createElement('span');
        container.className = 'bilingual-sentence-pair';
        
        const originalSpan = document.createElement('span');
        originalSpan.className = 'bilingual-original';
        // HTML이 포함된 경우 innerHTML 사용
        if (trans.originalHTML) {
          originalSpan.innerHTML = trans.originalHTML;
        } else {
          originalSpan.textContent = trans.original;
        }
        
        const translatedSpan = document.createElement('span');
        translatedSpan.className = 'bilingual-translated';
        const translatedText = trans.translated || trans.translatedHTML;
        // HTML이 포함된 경우 innerHTML 사용
        if (trans.translatedHTML) {
          translatedSpan.innerHTML = ` (${trans.translatedHTML})`;
        } else {
          translatedSpan.textContent = ` (${trans.translated})`;
        }
        
        container.appendChild(originalSpan);
        container.appendChild(translatedSpan);
        
        element.appendChild(container);
        if (index < translations.length - 1) {
          element.appendChild(document.createTextNode(' '));
        }
      });
      break;
  }
}

// HTML 태그를 보호하면서 번역하는 함수
async function translateHTMLWithProtection(element, targetLang) {
  const html = element.innerHTML;
  
  // HTML 태그를 임시로 특수 문자로 교체 (태그 안의 텍스트는 유지)
  const htmlParts = [];
  let protectedText = html;
  
  // 여는 태그와 닫는 태그를 각각 보호 (내용은 그대로 유지)
  // <a href="...">텍스트</a> → ⟨OPEN_0⟩텍스트⟨CLOSE_0⟩
  protectedText = protectedText.replace(/<(\w+)([^>]*)>/g, (match, tagName, attrs) => {
    const index = htmlParts.length;
    htmlParts.push({ type: 'open', tag: match });
    return `⟨OPEN_${index}⟩`;
  });
  
  protectedText = protectedText.replace(/<\/(\w+)>/g, (match, tagName) => {
    const index = htmlParts.length;
    htmlParts.push({ type: 'close', tag: match });
    return `⟨CLOSE_${index}⟩`;
  });
  
  if (htmlParts.length === 0) {
    // HTML 태그가 없으면 일반 번역
    return await translateTextWithLatexProtection(protectedText, targetLang);
  }
  
  console.log(`  🏷️  HTML 태그 ${htmlParts.length}개 보호 중...`);
  console.log(`  보호된 텍스트: ${protectedText.substring(0, 100)}...`);
  
  // 보호된 텍스트 번역 (태그는 플레이스홀더, 내용은 번역됨)
  const translated = await translateTextWithLatexProtection(protectedText, targetLang);
  
  console.log(`  번역 결과: ${translated.substring(0, 100)}...`);
  
  // 플레이스홀더를 원래 HTML 태그로 복원
  let restoredHTML = translated;
  htmlParts.forEach((item, index) => {
    if (item.type === 'open') {
      restoredHTML = restoredHTML.replace(`⟨OPEN_${index}⟩`, item.tag);
      // 번역기가 변형했을 경우 대비
      restoredHTML = restoredHTML.replace(new RegExp(`⟨?OPEN_?${index}⟩?`, 'g'), item.tag);
    } else {
      restoredHTML = restoredHTML.replace(`⟨CLOSE_${index}⟩`, item.tag);
      restoredHTML = restoredHTML.replace(new RegExp(`⟨?CLOSE_?${index}⟩?`, 'g'), item.tag);
    }
  });
  
  console.log(`  복원 결과: ${restoredHTML.substring(0, 100)}...`);
  
  return restoredHTML;
}

// LaTeX 수식을 보호하면서 번역하는 함수
async function translateTextWithLatexProtection(text, targetLang) {
  // 블록 수식만 보호 (인라인 변수는 번역에 포함시켜서 문맥 유지)
  const latexPatterns = [
    /\$\$[\s\S]+?\$\$/g,          // $$....$$ (여러 줄 수식)
  ];
  
  const latexParts = [];
  let protectedText = text;
  
  // 블록 LaTeX 수식들을 플레이스홀더로 교체
  latexPatterns.forEach(pattern => {
    protectedText = protectedText.replace(pattern, (match) => {
      const index = latexParts.length;
      latexParts.push(match);
      return `__LATEX_BLOCK_${index}__`;
    });
  });
  
  // LaTeX 블록이 없으면 그냥 번역
  if (latexParts.length === 0) {
    return await translateText(protectedText, targetLang);
  }
  
  console.log(`  🔬 LaTeX 블록 ${latexParts.length}개 보호 중...`);
  
  // 보호된 텍스트 번역
  const translated = await translateText(protectedText, targetLang);
  
  // 플레이스홀더를 원래 LaTeX로 복원
  let restoredText = translated;
  latexParts.forEach((latex, index) => {
    restoredText = restoredText.replace(`__LATEX_BLOCK_${index}__`, latex);
    // 번역기가 플레이스홀더를 변형했을 경우 대비
    restoredText = restoredText.replace(new RegExp(`__?LATEX_?BLOCK_?${index}__?`, 'gi'), latex);
  });
  
  return restoredText;
}

// 번역 API 호출 (여러 API 사용 - 폴백 지원)
async function translateText(text, targetLang) {
  try {
    // 캐시 확인 (같은 텍스트 중복 번역 방지)
    const cacheKey = `${text}_${targetLang}`;
    const cached = sessionStorage.getItem(cacheKey);
    if (cached) {
      return cached;
    }
    
    // 500자가 넘는 경우 콤마나 접속사로 분할하여 번역 후 합치기
    if (text.length > 450) {
      console.warn(`긴 텍스트 감지 (${text.length}자), 분할 번역 시도`);
      return await translateLongText(text, targetLang);
    }
    
    let translated = null;
    let lastError = null;
    
    // 사용자가 선택한 API 우선 시도
    if (preferredAPI === 'google') {
      try {
        translated = await translateWithGoogle(text, targetLang);
        if (translated && translated !== text) {
          sessionStorage.setItem(cacheKey, translated);
          return translated;
        }
      } catch (error) {
        console.log('Google Translate 실패:', error.message);
        lastError = error;
      }
    }
    
    if (preferredAPI === 'mymemory') {
      try {
        translated = await translateWithMyMemory(text, targetLang);
        if (translated && translated !== text) {
          sessionStorage.setItem(cacheKey, translated);
          return translated;
        }
      } catch (error) {
        console.log('MyMemory API 실패:', error.message);
        lastError = error;
      }
    }
    
    if (preferredAPI === 'libre' || !translated) {
      try {
        translated = await translateWithLibre(text, targetLang);
        if (translated && translated !== text) {
          sessionStorage.setItem(cacheKey, translated);
          return translated;
        }
      } catch (error) {
        console.log('LibreTranslate 실패:', error.message);
        lastError = error;
      }
    }
    
    // 모든 API 실패 시 폴백
    if (!translated) {
      // 선택하지 않은 API들도 시도 (Google 우선)
      const apis = ['google', 'libre', 'mymemory'];
      for (const api of apis) {
        if (api === preferredAPI) continue;
        
        try {
          if (api === 'mymemory') {
            translated = await translateWithMyMemory(text, targetLang);
          } else if (api === 'google') {
            translated = await translateWithGoogle(text, targetLang);
          } else if (api === 'libre') {
            translated = await translateWithLibre(text, targetLang);
          }
          
          if (translated && translated !== text) {
            sessionStorage.setItem(cacheKey, translated);
            return translated;
          }
        } catch (error) {
          console.log(`${api} API 폴백 실패:`, error.message);
          lastError = error;
          continue;
        }
      }
    }
    
    // 모든 API가 실패한 경우 원문 반환
    if (!translated) {
      console.warn('모든 번역 API 실패. 원문 반환:', text.substring(0, 50) + '...');
      if (lastError) {
        console.error('마지막 에러:', lastError);
      }
    }
    
    return translated || text;
  } catch (error) {
    console.error('번역 함수 오류:', error);
    return text;
  }
}

// 긴 텍스트를 분할하여 번역
async function translateLongText(text, targetLang) {
  console.log(`긴 텍스트 분할 번역 시작 (${text.length}자)`);
  
  // 콤마, 세미콜론, 접속사 등으로 분할
  const chunks = [];
  const splitPoints = [', and ', ', but ', ', or ', '; ', ', which ', ', that ', ', '];
  
  let remaining = text;
  let currentChunk = '';
  
  // 적절한 크기로 분할
  while (remaining.length > 0) {
    if (currentChunk.length + remaining.length <= 400) {
      currentChunk += remaining;
      remaining = '';
    } else {
      // 분할 포인트 찾기
      let splitFound = false;
      for (const splitPoint of splitPoints) {
        const searchText = currentChunk + remaining.substring(0, 450);
        const splitIndex = searchText.lastIndexOf(splitPoint);
        
        if (splitIndex > currentChunk.length && splitIndex < 450) {
          const newChunk = searchText.substring(0, splitIndex + splitPoint.length);
          chunks.push(newChunk);
          currentChunk = '';
          remaining = remaining.substring(newChunk.length - currentChunk.length);
          splitFound = true;
          break;
        }
      }
      
      if (!splitFound) {
        // 분할 포인트를 못 찾으면 400자로 강제 분할
        const cutPoint = Math.min(400, remaining.length);
        currentChunk += remaining.substring(0, cutPoint);
        chunks.push(currentChunk);
        currentChunk = '';
        remaining = remaining.substring(cutPoint);
      }
    }
  }
  
  if (currentChunk.length > 0) {
    chunks.push(currentChunk);
  }
  
  console.log(`텍스트를 ${chunks.length}개 청크로 분할`);
  
  // 각 청크 번역
  const translatedChunks = [];
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    console.log(`청크 ${i + 1}/${chunks.length} 번역 중 (${chunk.length}자): ${chunk.substring(0, 50)}...`);
    
    // 직접 API 호출 (재귀 방지)
    let translated = null;
    
    try {
      // Google 우선 시도 (가장 안정적)
      try {
        translated = await translateWithGoogle(chunk, targetLang);
        if (translated && translated !== chunk) {
          translatedChunks.push(translated);
          await new Promise(resolve => setTimeout(resolve, 200));
          continue;
        }
      } catch (e) {
        console.log(`청크 ${i + 1} Google 실패:`, e.message);
      }
      
      // LibreTranslate 시도
      if (!translated || translated === chunk) {
        try {
          translated = await translateWithLibre(chunk, targetLang);
          if (translated && translated !== chunk) {
            translatedChunks.push(translated);
            await new Promise(resolve => setTimeout(resolve, 200));
            continue;
          }
        } catch (e) {
          console.log(`청크 ${i + 1} LibreTranslate 실패:`, e.message);
        }
      }
      
      // MyMemory 시도 (일일 제한이 있으므로 마지막)
      if ((!translated || translated === chunk) && chunk.length <= 500) {
        try {
          translated = await translateWithMyMemory(chunk, targetLang);
          if (translated && translated !== chunk) {
            translatedChunks.push(translated);
            await new Promise(resolve => setTimeout(resolve, 200));
            continue;
          }
        } catch (e) {
          console.log(`청크 ${i + 1} MyMemory 실패:`, e.message);
        }
      }
      
      // 여전히 실패 시 원문 사용
      if (!translated || translated === chunk) {
        console.warn(`청크 ${i + 1} 번역 실패, 원문 사용`);
        translated = chunk;
      }
      
    } catch (error) {
      console.error(`청크 ${i + 1} 번역 오류:`, error);
      translated = chunk;
    }
    
    translatedChunks.push(translated);
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  
  const result = translatedChunks.join(' ');
  console.log(`긴 텍스트 분할 번역 완료: ${result.length}자`);
  return result;
}

// MyMemory Translation API (무료, 좋은 품질)
async function translateWithMyMemory(text, targetLang) {
  // MyMemory는 최대 500자까지 지원
  if (text.length > 500) {
    console.warn(`MyMemory: 텍스트가 너무 김 (${text.length}자 > 500자)`);
    throw new Error(`텍스트가 너무 깁니다 (${text.length}자 > 500자)`);
  }
  
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=auto|${targetLang}`;
  
  try {
    const response = await fetch(url);
    
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }
    
    const data = await response.json();
    
    if (data && data.responseData && data.responseData.translatedText) {
      // "PLEASE SELECT TWO DISTINCT LANGUAGES" 같은 에러 메시지 확인
      const translated = data.responseData.translatedText;
      
      // 에러 메시지 확인
      if (translated.toUpperCase().includes('PLEASE SELECT') || 
          translated.toUpperCase().includes('MYMEMORY WARNING') ||
          translated.toUpperCase().includes('INVALID') ||
          data.responseStatus !== 200) {
        console.error(`MyMemory 에러 응답:`, translated);
        throw new Error(`MyMemory 응답 오류: ${translated}`);
      }
      
      return translated;
    }
    
    // responseStatus 확인
    if (data && data.responseStatus && data.responseStatus !== 200) {
      throw new Error(`MyMemory API 상태 오류: ${data.responseStatus}`);
    }
    
    throw new Error('MyMemory API 응답 형식 오류');
  } catch (error) {
    console.error('MyMemory API 오류:', error);
    throw error;
  }
}

// Google Translate API (백업)
async function translateWithGoogle(text, targetLang) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${targetLang}&dt=t&q=${encodeURIComponent(text)}`;
  
  const response = await fetch(url);
  
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
  }
  
  const data = await response.json();
  
  if (data && data[0] && data[0][0] && data[0][0][0]) {
    return data[0][0][0];
  }
  
  throw new Error('Google Translate API 응답 형식 오류');
}

// LibreTranslate API (백업 - 공개 인스턴스 사용)
async function translateWithLibre(text, targetLang) {
  // 언어 코드 변환 (LibreTranslate는 다른 코드 사용)
  const langMap = {
    'ko': 'ko',
    'en': 'en',
    'ja': 'ja',
    'zh-CN': 'zh',
    'zh-TW': 'zh',
    'es': 'es',
    'fr': 'fr',
    'de': 'de'
  };
  
  const target = langMap[targetLang] || targetLang;
  
  const url = 'https://libretranslate.de/translate';
  
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      q: text,
      source: 'auto',
      target: target,
      format: 'text'
    })
  });
  
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
  }
  
  const data = await response.json();
  
  if (data && data.translatedText) {
    return data.translatedText;
  }
  
  if (data && data.error) {
    throw new Error(`LibreTranslate 오류: ${data.error}`);
  }
  
  throw new Error('LibreTranslate API 응답 형식 오류');
}

// 번역 적용 함수
function applyTranslation(node, originalText, translatedText, displayMode) {
  const parent = node.parentElement;
  if (!parent) return;
  
  switch (displayMode) {
    case 'inline':
      // 원문 아래에 번역문 표시
      const container = document.createElement('span');
      container.className = 'bilingual-translation';
      
      const originalSpan = document.createElement('span');
      originalSpan.className = 'bilingual-original';
      originalSpan.textContent = originalText;
      
      const translatedSpan = document.createElement('span');
      translatedSpan.className = 'bilingual-translated';
      translatedSpan.textContent = translatedText;
      
      container.appendChild(originalSpan);
      container.appendChild(document.createElement('br'));
      container.appendChild(translatedSpan);
      
      parent.replaceChild(container, node);
      break;
      
    case 'tooltip':
      // 마우스 오버 시 툴팁으로 표시
      const tooltipSpan = document.createElement('span');
      tooltipSpan.className = 'bilingual-translation bilingual-tooltip';
      tooltipSpan.textContent = originalText;
      tooltipSpan.setAttribute('data-translation', translatedText);
      tooltipSpan.title = translatedText;
      
      parent.replaceChild(tooltipSpan, node);
      break;
      
    case 'side':
      // 원문 옆에 번역문 표시
      const sideContainer = document.createElement('span');
      sideContainer.className = 'bilingual-translation bilingual-side';
      
      const origSpan = document.createElement('span');
      origSpan.className = 'bilingual-original';
      origSpan.textContent = originalText;
      
      const transSpan = document.createElement('span');
      transSpan.className = 'bilingual-translated';
      transSpan.textContent = ` (${translatedText})`;
      
      sideContainer.appendChild(origSpan);
      sideContainer.appendChild(transSpan);
      
      parent.replaceChild(sideContainer, node);
      break;
  }
}

// 페이지 원본 복구 함수
function resetPage() {
  // 번역된 요소들 찾기
  const translatedElements = document.querySelectorAll('.bilingual-translated-element');
  
  translatedElements.forEach(element => {
    const originalHTML = originalContent.get(element);
    if (originalHTML) {
      element.innerHTML = originalHTML;
      element.classList.remove('bilingual-translated-element', 'bilingual-tooltip');
      element.removeAttribute('title');
    }
  });
  
  originalContent.clear();
  isTranslated = false;
  
  // 세션 캐시도 정리
  sessionStorage.clear();
}
