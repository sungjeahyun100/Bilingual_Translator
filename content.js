// 번역 상태 관리
let originalContent = new Map();
let isTranslated = false;
let preferredAPI = 'google'; // 기본 API를 Google로 변경 (MyMemory는 일일 제한이 있음)

// MathJax 설정 및 로드
let mathJaxReady = false;

if (!window.MathJax) {
  window.MathJax = {
    tex: {
      inlineMath: [['$', '$'], ['\\(', '\\)']],
      displayMath: [['$$', '$$'], ['\\[', '\\]']],
      processEscapes: true,
      processEnvironments: true
    },
    options: {
      skipHtmlTags: ['script', 'noscript', 'style', 'textarea', 'pre']
    },
    startup: {
      pageReady: () => {
        console.log('MathJax 로드 완료');
        mathJaxReady = true;
        return MathJax.startup.defaultPageReady();
      }
    }
  };
  
  // MathJax 스크립트 로드
  const script = document.createElement('script');
  script.src = 'https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-mml-chtml.js';
  script.async = true;
  script.onload = () => {
    console.log('MathJax 스크립트 로드됨');
  };
  document.head.appendChild(script);
  console.log('MathJax 로드 시작...');
} else {
  mathJaxReady = true;
}

// LaTeX 위치 정보를 저장하는 함수들
function extractLatexWithPositions(element) {
  const latexPositions = [];
  const textContent = element.textContent;
  
  // 원본 HTML에서 렌더링된 수식 요소들 찾기
  const mathElements = element.querySelectorAll('.mwe-math-element, math, .katex');
  
  mathElements.forEach((mathEl, index) => {
    const mathText = mathEl.textContent || mathEl.innerText;
    const renderedHTML = mathEl.outerHTML;
    
    // textContent에서 해당 수식의 위치 찾기
    const position = textContent.indexOf(mathText);
    
    if (position !== -1) {
      latexPositions.push({
        index: index,
        position: position,
        originalText: mathText,
        renderedHTML: renderedHTML,
        placeholder: `__LATEX_POS_${index}__`
      });
    }
  });
  
  console.log(`LaTeX 위치 ${latexPositions.length}개 추출:`, latexPositions);
  return latexPositions;
}

function replaceLatexWithPlaceholders(text, latexPositions) {
  let result = text;
  
  // 뒤에서부터 교체 (위치 변화 방지)
  for (let i = latexPositions.length - 1; i >= 0; i--) {
    const latex = latexPositions[i];
    result = result.replace(latex.originalText, latex.placeholder);
  }
  
  return result;
}

function restoreLatexInTranslation(translatedText, latexPositions) {
  let result = translatedText;
  
  latexPositions.forEach(latex => {
    // 플레이스홀더를 렌더링된 HTML로 교체
    // 번역기가 플레이스홀더 주변에 공백을 추가할 수 있으므로 이를 제거
    const cleanPlaceholder = latex.placeholder.replace(/[^\w]/g, '\\$&');
    const placeholderRegex = new RegExp(`\\s*${cleanPlaceholder}\\s*`, 'g');
    result = result.replace(placeholderRegex, latex.renderedHTML);
    
    // 기본 교체도 시도 (안전망)
    result = result.replace(latex.placeholder, latex.renderedHTML);
  });
  
  // LaTeX 수식 주변의 불필요한 공백과 줄바꿈 정리
  result = cleanLatexSpacing(result);
  
  return result;
}

// LaTeX 수식 주변의 불필요한 공백을 정리하는 유틸리티 함수
function cleanLatexSpacing(text) {
  let result = text;
  
  // MathML, KaTeX, MathJax 수식 태그 주변의 공백 정리
  result = result.replace(/\s+(<(?:math|mjx-|span class="(?:mwe-math|katex))[^>]*>)/g, '$1');
  result = result.replace(/(<\/(?:math|mjx-[^>]*|span)>)\s+/g, '$1');
  
  // LaTeX 인라인 수식 \(...\) 주변 공백 정리
  result = result.replace(/\s+(\\\([^)]*\\\))\s+/g, ' $1 ');
  result = result.replace(/(\\\([^)]*\\\))\s+/g, '$1 ');
  result = result.replace(/\s+(\\\([^)]*\\\))/g, ' $1');
  
  // LaTeX 블록 수식 $$...$$ 주변 공백 정리
  result = result.replace(/\s+(\$\$[^$]*\$\$)\s+/g, ' $1 ');
  result = result.replace(/(\$\$[^$]*\$\$)\s+/g, '$1 ');
  result = result.replace(/\s+(\$\$[^$]*\$\$)/g, ' $1');
  
  // 수식 내부의 과도한 공백 정리 (수식의 의미는 유지)
  result = result.replace(/(\\\([^)]*)\s{2,}([^)]*\\\))/g, '$1 $2');
  result = result.replace(/(\$\$[^$]*)\s{2,}([^$]*\$\$)/g, '$1 $2');
  
  return result;
}

// HTML을 순수 텍스트로 변환하는 유틸리티 함수
function htmlToPlainText(html) {
  if (!html) return '';
  
  // 임시 div 엘리먼트 생성
  const tempDiv = document.createElement('div');
  tempDiv.innerHTML = html;
  
  // textContent로 순수 텍스트 추출
  return tempDiv.textContent || tempDiv.innerText || '';
}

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
  const selector = 'p, h1, h2, h3, h4, h5, h6, li, td, th, div, blockquote, figcaption, article, section';
  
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
    
    // 주석이나 코드 블록 관련 클래스 제외 (단, block-math는 허용)
    const className = element.className || '';
    if (typeof className === 'string' && 
        (className.includes('comment') || 
         className.includes('code') || 
         className.includes('highlight') ||
         className.includes('syntax') ||
         (className.includes('math') && !className.includes('block-math')) ||
         className.includes('latex') ||
         className.includes('katex') ||
         className.includes('mathjax'))) {
      console.log(`코드/주석으로 판정하여 제외: ${element.textContent.substring(0, 50)}...`);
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

// 요소 전체를 하나로 번역 (문단 단위) - LaTeX 위치 기억 시스템
async function translateElementAsWhole(element, targetLang, displayMode) {
  const rawText = element.textContent.trim();
  const text = rawText.replace(/\s+/g, ' ');
  
  if (!text || text.length === 0) return;
  
  console.log(`=== 문단 번역 시작 (${text.length}자) ===`);
  console.log(`원문: ${text.substring(0, 100)}...`);
  
  // LaTeX 위치 정보 추출
  const latexPositions = extractLatexWithPositions(element);
  
  // LaTeX를 플레이스홀더로 교체한 텍스트로 번역
  const textWithPlaceholders = replaceLatexWithPlaceholders(text, latexPositions);
  
  const sentences = splitIntoSentences(textWithPlaceholders);
  console.log(`문장 개수: ${sentences.length}개`);
  
  // 1개 문장: 통째로 번역
  if (sentences.length === 1) {
    console.log('단일 문장 -> 통째로 번역');
    
    const trans = await translateTextWithLatexProtection(textWithPlaceholders, targetLang);
    console.log(`번역 결과: "${trans ? trans.substring(0, 50) + '...' : 'null'}"`);
    
    if (trans) {
      // 번역된 텍스트에 LaTeX 복원
      const restoredTranslation = restoreLatexInTranslation(trans, latexPositions);
      
      // 원본 HTML과 복원된 번역을 표시
      const wrap = document.createElement('div');
      wrap.className = 'bilingual-sentence-pair';
      
      const orig = document.createElement('div');
      orig.className = 'bilingual-original';
      orig.innerHTML = element.innerHTML;
      
      const tran = document.createElement('div');
      tran.className = 'bilingual-translated';
      // LaTeX 복원된 번역문에서 추가적인 공백 정리 후 순수 텍스트로 표시
      const cleanedRestoredTranslation = cleanLatexSpacing(restoredTranslation);
      const plainTextTranslation = htmlToPlainText(cleanedRestoredTranslation);
      tran.textContent = plainTextTranslation;
      
      wrap.append(orig, tran);
      element.innerHTML = '';
      element.appendChild(wrap);
    }
    return;
  }
  
  // 복수 문장: 문장별로 번역
  console.log('복수 문장 -> 문장별 번역');
  
  const translatedSentences = [];
  
  for (let i = 0; i < sentences.length; i++) {
    const sentence = sentences[i].trim();
    if (sentence.length > 0) {
      console.log(`문장 ${i + 1}/${sentences.length}: "${sentence.substring(0, 50)}..." (${sentence.length}자)`);
      const trans = await translateText(sentence, targetLang);
      
      if (trans) {
        // 각 문장별로 LaTeX 복원 (해당 문장에 포함된 LaTeX만)
        const sentenceLatex = latexPositions.filter(latex => 
          sentence.includes(latex.placeholder)
        );
        const restoredTrans = restoreLatexInTranslation(trans, sentenceLatex);
        
        // 원본 문장에서도 플레이스홀더를 LaTeX로 복원
        const restoredOrig = restoreLatexInTranslation(sentence, sentenceLatex);
        
        translatedSentences.push({
          original: restoredOrig,
          translated: restoredTrans
        });
        
        console.log(`번역 완료: "${restoredTrans.substring(0, 50)}..."`);
      }
      
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  
  if (translatedSentences.length > 0) {
    console.log(`✅ 번역 ${translatedSentences.length}개 완료, 표시 시작`);
    
    // HTML이 있는 케이스로 처리 (LaTeX가 포함되어 있으므로)
    const wrap = document.createElement('div');
    wrap.className = 'bilingual-sentence-pair';
    
    const orig = document.createElement('div');
    orig.className = 'bilingual-original';
    orig.innerHTML = element.innerHTML;
    
    const tran = document.createElement('div');
    tran.className = 'bilingual-translated';
    
    // 모든 번역 문장을 합치기
    const combinedTranslation = translatedSentences.map(t => t.translated).join(' ');
    tran.innerHTML = combinedTranslation;
    
    wrap.append(orig, tran);
    element.innerHTML = '';
    element.appendChild(wrap);
  } else {
    console.log(`⚠️ 번역된 문장 없음`);
  }
}

// 중간 길이 텍스트 번역 (300-600자, 마침표로만 분할)
async function translateMediumText(text, targetLang) {
  console.log(`중간 길이 텍스트 번역 시작 (${text.length}자)`);
  
  // 마침표로만 분할
  const chunks = [];
  const splitPattern = /\.\s+/g;
  let lastIndex = 0;
  let match;
  
  while ((match = splitPattern.exec(text)) !== null) {
    const chunk = text.substring(lastIndex, match.index + 1).trim();
    if (chunk.length >= 50) { // 최소 50자
      chunks.push(chunk);
      lastIndex = match.index + match[0].length;
    }
  }
  
  // 남은 텍스트
  const remaining = text.substring(lastIndex).trim();
  if (remaining.length > 0) {
    chunks.push(remaining);
  }
  
  // 청크가 없으면 전체를 하나로
  if (chunks.length === 0) {
    chunks.push(text);
  }
  
  console.log(`마침표로 ${chunks.length}개 청크 분할`);
  
  // 각 청크 번역
  const translatedChunks = [];
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    console.log(`중간 청크 ${i + 1}/${chunks.length} 번역 중 (${chunk.length}자)`);
    
    try {
      const trans = await translateTextWithLatexProtection(chunk, targetLang);
      translatedChunks.push(trans || chunk);
    } catch (error) {
      console.error(`중간 청크 ${i + 1} 번역 실패:`, error);
      translatedChunks.push(chunk);
    }
    
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  
  return translatedChunks.join(' ');
}

// 요소를 문장 단위로 번역
async function translateElementBySentences(element, targetLang, displayMode) {
  const rawText = element.textContent.trim();
  // 연속된 공백/줄바꿈을 하나의 공백으로 정리
  const text = rawText.replace(/\s+/g, ' ');
  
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
      
      // 긴 문장이나 LaTeX가 포함된 문장은 보호 번역 사용
      const hasLatex = /\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\$\$[\s\S]+?\$\$|<math[\s\S]*?<\/math>/gi.test(trimmed);
      const isLongSentence = trimmed.length > 400;
      
      let translated;
      if (hasLatex || isLongSentence) {
        console.log(`  LaTeX 포함(${hasLatex}) 또는 긴 문장(${isLongSentence}), 보호 번역 사용`);
        translated = await translateTextWithLatexProtection(trimmed, targetLang);
      } else {
        translated = await translateText(trimmed, targetLang);
      }
      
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
  
  // 그리스 문자나 수학 기호가 많이 포함된 텍스트인지 확인
  const greekMathCount = (text.match(/[αβγδεζηθικλμνξπρστυφχψωΑΒΓΔΕΖΗΘΙΚΛΜΝΞΠΡΣΤΥΦΧΨΩ]|\\[a-zA-Z]+|(?:alpha|beta|gamma|delta|epsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|chi|psi|omega)[αβγδεζηθικλμνξπρστυφχψωΑΒΓΔΕΖΗΘΙΚΛΜΝΞΠΡΣΤΥΦΧΨΩ]*|alpha|beta|gamma|delta|epsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|chi|psi|omega/gi) || []).length;
  const mathSymbolCount = (text.match(/[±×÷√∑∏∫∂∇∆∞≈≠≤≥∈∉⊂⊆⊃⊇∪∩∅∘⊕⊗⊙⟨⟩]|\|[^|]+\||[a-zA-Z]+[₀-₉₊₋₌₍₎]+|[a-zA-Z]+[⁰-⁹⁺⁻⁼⁽⁾]+/g) || []).length;
  
  const totalMathElements = greekMathCount + mathSymbolCount;
  const isMathHeavy = totalMathElements > 5; // 수학 요소가 5개 이상이면 수학 중심 텍스트로 판단
  
  if (isMathHeavy) {
    console.log(`수학 중심 텍스트 감지 (그리스 문자 ${greekMathCount}개, 수학 기호 ${mathSymbolCount}개), 보수적 문장 분리 적용`);
  }
  
  // LaTeX 수식 위치 찾기
  const latexPatterns = [
    /\$\$[\s\S]*?\$\$/g,           // $$...$$
    /\$[^\$]+\$/g,                 // $...$
    /<math[\s\S]*?<\/math>/gi,     // <math>...</math> (위키피디아)
    /\{\\displaystyle[\s\S]*?\}/g, // {\displaystyle ...} (중첩 중괄호 포함)
    /\\\w+/g,                      // \command (간단한 명령어)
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
  
  // 문장 종료 기호 찾기 (., !, ?, ;)
  // 세미콜론도 문장 종료로 취급 (수학 텍스트에서 자주 사용)
  const sentenceEndRegex = /[.!?;]+/g;
  let match;
  
  while ((match = sentenceEndRegex.exec(text)) !== null) {
    const endPos = match.index + match[0].length;
    const currentLength = match.index;
    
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
        afterChar && /\d/.test(afterChar) &&
        currentLength < 5) {
      // 소수점이므로 건너뛰기
      continue;
    }

    // 점문자 뒤가 공백인 경우 건너뛰기
    if (match[0] === '.' && 
        beforeChar && /\d/.test(beforeChar) && 
        afterChar && /\s/.test(afterChar) &&
        currentLength < 5) {
      // 문단 제목이므로 건너뛰기
      continue;
    }
    
    // 약어 확인 (예: Dr., Mr., etc., e.g., i.e.)
    const beforeText = text.substring(Math.max(0, match.index - 5), match.index + 1);
    if (match[0] === '.' && /\b[A-Za-z]\.$/.test(beforeText)) {
      // 약어일 가능성이 있으므로 건너뛰기
      continue;
    }
    
    // 각주/인용 패턴 확인 (예: [5]: 25.1.3)
    // 마침표 뒤에 숫자나 콜론이 오는 경우
    const afterText = text.substring(endPos, endPos + 10);
    if (match[0] === '.' && /^\s*\d/.test(afterText)) {
      // 각주 참조일 가능성 (e.g., "...parameter.[5]: 25.1.3")
      continue;
    }
    
    // 다음 문자 확인
    const remaining = text.substring(endPos).trimStart();
    
    // 세미콜론은 무조건 문장 종료로 처리
    if (match[0] === ';') {
      const sentence = text.substring(currentPos, endPos).trim();
      if (sentence.length > 0) {
        sentences.push(sentence);
        currentPos = endPos;
      }
      continue;
    }
    
    // 그리스 문자나 수학 기호 나열 패턴 확인
    // 마침표 뒤에 그리스 문자, 수학 용어, 수학 기호가 오는 경우 문장을 분리하지 않음
    const greekMathPattern = /^\s*(?:[αβγδεζηθικλμνξπρστυφχψωΑΒΓΔΕΖΗΘΙΚΛΜΝΞΠΡΣΤΥΦΧΨΩ±×÷√∑∏∫∂∇∆∞≈≠≤≥∈∉⊂⊆⊃⊇∪∩∅∘⊕⊗⊙⟨⟩]|(?:alpha|beta|gamma|delta|epsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|chi|psi|omega)[αβγδεζηθικλμνξπρστυφχψωΑΒΓΔΕΖΗΘΙΚΛΜΝΞΠΡΣΤΥΦΧΨΩ]*|alpha|beta|gamma|delta|epsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|chi|psi|omega|sin|cos|tan|log|exp|max|min|sum|prod|int|lim|절대값|분수|제곱근|모듈로|더하기|빼기|곱하기|나누기)\b/i;
    if (match[0] === '.' && greekMathPattern.test(remaining)) {
      // 그리스 문자나 수학 용어가 이어지므로 문장을 분리하지 않음
      continue;
    }
    
    // 문장 끝 판별: 
    // 1. 텍스트가 끝났거나
    // 2. 공백 후 대문자로 시작 (실제 문장의 시작)
    // 단, 각주 패턴([숫자]: 숫자.숫자.숫자)은 제외
    const isFootnote = /^\s*\[\d+\]:\s*\d/.test(remaining);
    
    if (!isFootnote && (remaining.length === 0 || /^[A-Z]/.test(remaining))) {
      // 수학 중심 텍스트에서는 더 보수적으로 문장 분리
      if (isMathHeavy) {
        // 수학 텍스트에서는 명확한 문장 종료만 인정
        // 마침표 뒤에 공백과 대문자가 오고, 그 뒤에 동사가 있어야 함
        const nextWords = remaining.split(/\s+/).slice(0, 3).join(' ');
        const hasVerb = /\b(is|are|was|were|have|has|had|do|does|did|can|could|will|would|should|must|may|might|represent|show|indicate|express|denote|mean|use|appear|occur|exist|contain|include)\b/i.test(nextWords);
        
        if (!hasVerb && remaining.length > 0) {
          // 동사가 없으면 문장 분리 안 함 (수학 기호 나열일 가능성)
          continue;
        }
      }
      
      // 실제 문장 끝
      const sentence = text.substring(currentPos, endPos).trim();
      if (sentence.length > 0) {
        sentences.push(sentence);
        currentPos = endPos;
      }
    }
  }
  
  // 남은 텍스트 추가
  const remaining = text.substring(currentPos).trim();
  if (remaining.length > 0) {
    // 남은 텍스트가 너무 길면 적절히 분할
    if (remaining.length > 800 && !isMathHeavy) {
      // 수학 텍스트가 아니고 800자가 넘는 경우에만 강제 분할
      const chunks = [];
      let pos = 0;
      while (pos < remaining.length) {
        const nextPos = Math.min(pos + 600, remaining.length);
        const chunk = remaining.substring(pos, nextPos);
        chunks.push(chunk);
        pos = nextPos;
      }
      sentences.push(...chunks);
    } else {
      sentences.push(remaining);
    }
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
        // 번역문을 순수 텍스트로만 표시 (HTML 렌더링 제거)
        let cleanedTranslation = cleanLatexSpacing(trans.translated);
        // HTML 태그를 제거하고 순수 텍스트만 추출
        const plainTextTranslation = htmlToPlainText(cleanedTranslation);
        
        translatedSpan.textContent = plainTextTranslation;
        
        container.appendChild(originalSpan);
        container.appendChild(document.createElement('br'));
        container.appendChild(translatedSpan);
        
        element.appendChild(container);
        if (index < translations.length - 1) {
          element.appendChild(document.createTextNode(' '));
        }
      });
      
      // 순수 텍스트 모드에서는 LaTeX 렌더링 건너뛰기
      // LaTeX 렌더러는 필요시에만 호출 (HTML 모드에서)
      break;
      
    case 'tooltip':
      // 원문 유지하고 툴팁으로 번역 표시 (순수 텍스트)
      const tooltipText = translations.map(t => htmlToPlainText(t.translated)).join(' ');
      element.title = tooltipText;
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
        // 번역문을 순수 텍스트로만 표시 (HTML 렌더링 제거)
        let cleanedTranslation = cleanLatexSpacing(trans.translated);
        // HTML 태그를 제거하고 순수 텍스트만 추출
        const plainTextTranslation = htmlToPlainText(cleanedTranslation);
        
        translatedSpan.textContent = ` (${plainTextTranslation})`;
        
        container.appendChild(originalSpan);
        container.appendChild(translatedSpan);
        
        element.appendChild(container);
        if (index < translations.length - 1) {
          element.appendChild(document.createTextNode(' '));
        }
      });
      
      // 순수 텍스트 모드에서는 LaTeX 렌더링 건너뛰기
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
  // 모든 LaTeX 수식을 보호 (인라인과 블록 모두)
  const latexPatterns = [
    /\$\$[\s\S]+?\$\$/g,          // $$....$$ (여러 줄 수식)
    /\\\([\s\S]*?\\\)/g,          // \(...\) (인라인 수식)
    /\\\[[\s\S]*?\\\]/g,          // \[...\] (블록 수식)
    /<math[\s\S]*?<\/math>/gi,   // <math>...</math> (위키피디아 수식)
  ];
  
  // 그리스 문자 및 수학 기호 보호 패턴 추가
  const greekProtectionPatterns = [
    /[αβγδεζηθικλμνξπρστυφχψωΑΒΓΔΕΖΗΘΙΚΛΜΝΞΠΡΣΤΥΦΧΨΩ]+/g,  // 유니코드 그리스 문자
    /(?:alpha|beta|gamma|delta|epsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|chi|psi|omega)[αβγδεζηθικλμνξπρστυφχψωΑΒΓΔΕΖΗΘΙΚΛΜΝΞΠΡΣΤΥΦΧΨΩ]*/gi,  // 그리스 문자 이름+기호 조합 (alphaα, betaβ 등)
    /\b(?:alpha|beta|gamma|delta|epsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|chi|psi|omega)\b/gi,  // 단독 그리스 문자 이름
  ];
  
  // 수학 기호 보호 패턴 추가
  const mathSymbolPatterns = [
    /[±×÷√∑∏∫∂∇∆∞≈≠≤≥∈∉⊂⊆⊃⊇∪∩∅∘⊕⊗⊙⟨⟩]/g,  // 수학 기호들
    /\|[^|]+\|/g,  // 절대값 |x|
    /[a-zA-Z]+[₀-₉₊₋₌₍₎]+/g,  // 하첨자가 있는 변수들
    /[a-zA-Z]+[⁰-⁹⁺⁻⁼⁽⁾]+/g,  // 위첨자가 있는 변수들
  ];
  
  const latexParts = [];
  const greekParts = [];
  const mathParts = [];
  let protectedText = text;
  
  // 모든 LaTeX 수식들을 플레이스홀더로 교체
  latexPatterns.forEach(pattern => {
    protectedText = protectedText.replace(pattern, (match) => {
      const index = latexParts.length;
      latexParts.push(match);
      return `__LATEX_${index}__`;  // 더 간단한 플레이스홀더
    });
  });
  
  // 그리스 문자들도 보호 (긴 나열의 경우)
  const greekCount = (text.match(/[αβγδεζηθικλμνξπρστυφχψωΑΒΓΔΕΖΗΘΙΚΛΜΝΞΠΡΣΤΥΦΧΨΩ]|(?:alpha|beta|gamma|delta|epsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|chi|psi|omega)[αβγδεζηθικλμνξπρστυφχψωΑΒΓΔΕΖΗΘΙΚΛΜΝΞΠΡΣΤΥΦΧΨΩ]*|alpha|beta|gamma|delta|epsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|chi|psi|omega/gi) || []).length;
  
  // 수학 기호 개수 확인
  const mathSymbolCount = (text.match(/[±×÷√∑∏∫∂∇∆∞≈≠≤≥∈∉⊂⊆⊃⊇∪∩∅∘⊕⊗⊙⟨⟩]|\|[^|]+\||[a-zA-Z]+[₀-₉₊₋₌₍₎]+|[a-zA-Z]+[⁰-⁹⁺⁻⁼⁽⁾]+/g) || []).length;
  
  if (greekCount > 6) {  // 그리스 문자가 6개 이상이면 보호 (이름+기호 조합 고려하여 임계값 낮춤)
    console.log(`그리스 문자 다수 감지 (${greekCount}개), 보호 적용`);
    greekProtectionPatterns.forEach(pattern => {
      protectedText = protectedText.replace(pattern, (match) => {
        const index = greekParts.length;
        greekParts.push(match);
        return `__GREEK_${index}__`;
      });
    });
  }
  
  if (mathSymbolCount > 5) {  // 수학 기호가 5개 이상이면 보호
    console.log(`수학 기호 다수 감지 (${mathSymbolCount}개), 보호 적용`);
    mathSymbolPatterns.forEach(pattern => {
      protectedText = protectedText.replace(pattern, (match) => {
        const index = mathParts.length;
        mathParts.push(match);
        return `__MATH_${index}__`;
      });
    });
  }
  
  // LaTeX 블록, 그리스 문자, 수학 기호가 없으면 그냥 번역
  if (latexParts.length === 0 && greekParts.length === 0 && mathParts.length === 0) {
    return await translateText(protectedText, targetLang);
  }
  
  console.log(`  🔬 LaTeX 수식 ${latexParts.length}개, 그리스 문자 그룹 ${greekParts.length}개, 수학 기호 그룹 ${mathParts.length}개 보호 중...`);
  
  // 보호된 텍스트 번역
  const translated = await translateText(protectedText, targetLang);
  
  // 플레이스홀더를 원래 LaTeX로 복원
  let restoredText = translated;
  latexParts.forEach((latex, index) => {
    const placeholder = `__LATEX_${index}__`;
    
    // 번역기가 플레이스홀더 주변에 공백을 추가할 수 있으므로 이를 고려한 정규식 사용
    const placeholderRegex = new RegExp(`\\s*__LATEX_${index}__\\s*`, 'g');
    restoredText = restoredText.replace(placeholderRegex, latex);
    
    // 기본 교체도 시도 (안전망)
    restoredText = restoredText.replace(placeholder, latex);
    
    // 번역기가 플레이스홀더를 변형했을 경우 대비
    restoredText = restoredText.replace(new RegExp(`\\s*__?LATEX_?${index}__?\\s*`, 'gi'), latex);
  });
  
  // 그리스 문자 복원
  greekParts.forEach((greek, index) => {
    const placeholder = `__GREEK_${index}__`;
    
    // 번역기가 플레이스홀더 주변에 공백을 추가할 수 있으므로 이를 고려한 정규식 사용
    const placeholderRegex = new RegExp(`\\s*__GREEK_${index}__\\s*`, 'g');
    restoredText = restoredText.replace(placeholderRegex, greek);
    
    // 기본 교체도 시도 (안전망)
    restoredText = restoredText.replace(placeholder, greek);
    
    // 번역기가 플레이스홀더를 변형했을 경우 대비
    restoredText = restoredText.replace(new RegExp(`\\s*__?GREEK_?${index}__?\\s*`, 'gi'), greek);
  });
  
  // 수학 기호 복원
  mathParts.forEach((math, index) => {
    const placeholder = `__MATH_${index}__`;
    
    // 번역기가 플레이스홀더 주변에 공백을 추가할 수 있으므로 이를 고려한 정규식 사용
    const placeholderRegex = new RegExp(`\\s*__MATH_${index}__\\s*`, 'g');
    restoredText = restoredText.replace(placeholderRegex, math);
    
    // 기본 교체도 시도 (안전망)
    restoredText = restoredText.replace(placeholder, math);
    
    // 번역기가 플레이스홀더를 변형했을 경우 대비
    restoredText = restoredText.replace(new RegExp(`\\s*__?MATH_?${index}__?\\s*`, 'gi'), math);
  });
  
  // LaTeX 수식 주변의 불필요한 공백과 줄바꿈 정리
  restoredText = cleanLatexSpacing(restoredText);
  
  return restoredText;
}

// 번역문에서 <math> 태그를 렌더링된 수식으로 교체
async function replaceMathTagsWithRendered(translatedElement, originalElement) {
  let modified = false;
  
  // 1. <math> 태그 처리
  const mathTags = translatedElement.querySelectorAll('math');
  if (mathTags.length > 0) {
    console.log(`<math> 태그 ${mathTags.length}개 발견`);
    mathTags.forEach((mathTag) => {
      let latex = mathTag.textContent || mathTag.innerHTML;
      
      if (latex.includes('\\displaystyle')) {
        latex = latex.replace(/\{\\displaystyle\s*([\s\S]*?)\}/g, '$$displaystyle $1$$');
      } else if (!latex.startsWith('$')) {
        latex = '$$' + latex + '$$';
      }
      
      const textNode = document.createTextNode(latex);
      mathTag.parentNode.replaceChild(textNode, mathTag);
      modified = true;
    });
  }
  
  // 2. 텍스트에서 LaTeX 패턴 찾기 ({\displaystyle ...})
  const walker = document.createTreeWalker(
    translatedElement,
    NodeFilter.SHOW_TEXT,
    null,
    false
  );
  
  const textNodes = [];
  let node;
  while (node = walker.nextNode()) {
    if (node.nodeValue && node.nodeValue.includes('\\displaystyle')) {
      textNodes.push(node);
    }
  }
  
  console.log(`LaTeX 패턴 포함 텍스트 노드 ${textNodes.length}개 발견`);
  
  textNodes.forEach((textNode) => {
    let text = textNode.nodeValue;
    
    // {\displaystyle ...} 패턴을 $$ ... $$로 변환
    const latexPattern = /\{\\displaystyle\s+([^}]+)\}/g;
    let hasLatex = false;
    
    text = text.replace(latexPattern, (match, content) => {
      hasLatex = true;
      return `$$${content}$$`;
    });
    
    // 단순 LaTeX 변수도 변환 (예: \rho, \Lambda)
    const simpleLatexPattern = /\\([a-zA-Z]+)/g;
    text = text.replace(simpleLatexPattern, (match) => {
      hasLatex = true;
      return `$${match}$`;  // 인라인 수식
    });
    
    if (hasLatex) {
      textNode.nodeValue = text;
      modified = true;
    }
  });
  
  if (!modified) {
    console.log('LaTeX 수식 없음');
    return;
  }
  
  // MathJax가 로드될 때까지 기다린 후 렌더링
  const waitForMathJax = async () => {
    let attempts = 0;
    while (attempts < 50) {  // 최대 5초 대기
      if (window.MathJax && window.MathJax.typesetPromise) {
        try {
          await MathJax.typesetPromise([translatedElement]);
          console.log('MathJax 렌더링 완료');
          return;
        } catch (err) {
          console.error('MathJax 렌더링 오류:', err);
        }
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 100));
      attempts++;
    }
    console.warn('MathJax 로드 타임아웃');
  };
  
  waitForMathJax();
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
  
  // LaTeX 수식이 있는 경우 먼저 보호해서 번역
  const hasLatex = /\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\$\$[\s\S]+?\$\$|<math[\s\S]*?<\/math>/gi.test(text);
  if (hasLatex) {
    console.log('LaTeX 수식 감지, LaTeX 보호 번역 사용');
    return await translateTextWithLatexProtection(text, targetLang);
  }
  
  // 마침표, 세미콜론, 접속사 등으로 분할 (우선순위 순서)
  const chunks = [];
  const splitPoints = [
    '. ', 
    '; ', 
    ', and ', 
    ', but ', 
    ', or ', 
    ', which ', 
    ', that ', 
    ' are ', 
    ' represent ', 
    ' used in ', 
    ' show ', 
    ' express ', 
    ', '
  ];
  const MIN_CHUNK_SIZE = 80;  // 최소 청크 크기
  const MAX_CHUNK_SIZE = 300; // 최대 청크 크기 (Google API 안정성 위해 300으로 제한)
  
  let position = 0; // 현재 처리 위치
  
  // 적절한 크기로 분할
  while (position < text.length) {
    const remaining = text.length - position;
    
    // 남은 텍스트가 MAX_CHUNK_SIZE 이하면 전체 추가
    if (remaining <= MAX_CHUNK_SIZE) {
      chunks.push(text.substring(position));
      break;
    }
    
    // 분할 포인트 찾기 (position부터 position+MAX_CHUNK_SIZE 범위에서)
    let bestSplitPos = -1;
    let bestSplitLen = 0;
    
    for (const splitPoint of splitPoints) {
      // position+MIN_CHUNK_SIZE부터 position+MAX_CHUNK_SIZE 사이에서 마지막 splitPoint 찾기
      const searchStart = position + MIN_CHUNK_SIZE;
      const searchEnd = Math.min(position + MAX_CHUNK_SIZE, text.length);
      const searchText = text.substring(position, searchEnd);
      
      const splitIndex = searchText.lastIndexOf(splitPoint);
      
      if (splitIndex >= MIN_CHUNK_SIZE) {
        bestSplitPos = position + splitIndex + splitPoint.length;
        bestSplitLen = splitIndex + splitPoint.length;
        break; // 첫 번째(가장 우선순위 높은) 매치 사용
      }
    }
    
    if (bestSplitPos > position) {
      // 분할 포인트 발견
      chunks.push(text.substring(position, bestSplitPos));
      position = bestSplitPos;
    } else {
      // 분할 포인트를 못 찾으면 MAX_CHUNK_SIZE로 강제 분할
      const endPos = Math.min(position + MAX_CHUNK_SIZE, text.length);
      chunks.push(text.substring(position, endPos));
      position = endPos;
    }
  }
  
  console.log(`텍스트를 ${chunks.length}개 청크로 분할`);
  chunks.forEach((chunk, i) => {
    console.log(`  청크 ${i + 1}: ${chunk.length}자, 시작="${chunk.substring(0, 20)}...", 끝="...${chunk.substring(chunk.length - 20)}"`);
  });
  
  // 각 청크 번역
  const translatedChunks = [];
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    console.log(`청크 ${i + 1}/${chunks.length} 번역 중 (${chunk.length}자): ${chunk.substring(0, 50)}...`);
    
    // 각 청크에 LaTeX가 포함되어 있는지 확인하고 보호 번역 사용
    const chunkHasLatex = /\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\$\$[\s\S]+?\$\$|<math[\s\S]*?<\/math>/gi.test(chunk);
    
    let translated = null;
    
    if (chunkHasLatex) {
      // LaTeX 포함 청크는 보호 번역 사용
      console.log(`청크 ${i + 1}에 LaTeX 감지, 보호 번역 사용`);
      try {
        translated = await translateTextWithLatexProtection(chunk, targetLang);
        if (translated && translated !== chunk) {
          console.log(`청크 ${i + 1} LaTeX 보호 번역 성공`);
        }
      } catch (e) {
        console.log(`청크 ${i + 1} LaTeX 보호 번역 실패:`, e.message);
      }
    }
    
    // LaTeX가 없거나 보호 번역이 실패한 경우 일반 번역 시도
    if (!translated || translated === chunk) {
      try {
        // Google 우선 시도 (가장 안정적)
        try {
          translated = await translateWithGoogle(chunk, targetLang);
          if (translated && translated !== chunk) {
            console.log(`청크 ${i + 1} Google 번역 성공`);
          }
        } catch (e) {
          console.log(`청크 ${i + 1} Google 실패:`, e.message);
        }
        
        // LibreTranslate 시도
        if (!translated || translated === chunk) {
          try {
            translated = await translateWithLibre(chunk, targetLang);
            if (translated && translated !== chunk) {
              console.log(`청크 ${i + 1} LibreTranslate 번역 성공`);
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
              console.log(`청크 ${i + 1} MyMemory 번역 성공`);
            }
          } catch (e) {
            console.log(`청크 ${i + 1} MyMemory 실패:`, e.message);
          }
        }
        
        // 여전히 실패 시 원문 사용
        if (!translated || translated === chunk) {
          console.warn(`청크 ${i + 1} 번역 실패, 원문 사용`);
          translatedChunks.push(chunk);
        } else {
          translatedChunks.push(translated);
        }
        
      } catch (error) {
        console.error(`청크 ${i + 1} 번역 오류:`, error);
        translatedChunks.push(chunk);
      }
    } else {
      // LaTeX 보호 번역이 성공한 경우
      translatedChunks.push(translated);
    }
    
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  
  console.log(`번역된 청크 수: ${translatedChunks.length}`);
  translatedChunks.forEach((chunk, i) => {
    console.log(`  번역된 청크 ${i + 1}: ${chunk.length}자`);
  });
  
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
  
  if (data && data[0] && Array.isArray(data[0])) {
    // Google Translate는 긴 텍스트를 여러 세그먼트로 나누어 반환
    // 모든 세그먼트를 결합해야 완전한 번역 결과를 얻을 수 있음
    const segments = [];
    for (const segment of data[0]) {
      if (segment && segment[0]) {
        segments.push(segment[0]);
      }
    }
    
    if (segments.length > 0) {
      const fullTranslation = segments.join('');
      console.log(`Google Translate: ${segments.length}개 세그먼트 결합`);
      return fullTranslation;
    }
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
