**버그 리포트**
일련번호: %Y-%m-%d-%H%M (발견일자)

일련번호 2025-10-18-0239: latex-test.html의 8번, 10번, 11번 청크 번역 씹힘 버그.
1) 8번 청크는 isCodeOrComment함수에서 특수문자가 50%를 넘겨서 div로 묶인 제목과 함께 번역이 씹혀짐.
2) 10번, 11번 청크는 아직 잘 모르겠음.

해결됨: getTranslatableElements 요소에 div 블록 추가해서 수정

일련번호 2025-10-18-0256: **원본 복구 버튼 작동 불가 버그**
- 증상: 번역 후 "원본으로 복구" 버튼을 눌러도 원본 상태로 돌아가지 않음
- 발생 상황: LaTeX 위치 기억 시스템 도입 후 발생
- 예상 원인: 
  1) originalContent Map에 저장된 원본과 현재 DOM 구조 불일치
  2) resetPage() 함수에서 새로운 번역 구조 (.bilingual-sentence-pair) 인식 못함
  3) isTranslated 플래그 관리 문제
- 영향도: 높음 (기본 기능 작동 불가)
- 우선순위: 긴급 수정 필요

해결됨: resetPage() 함수에서 .bilingual-sentence-pair 인식하도록 수정

일련번호 2025-10-18-0302: **문장 분리 시 약어/소수점 오분할 버그**
- 증상: splitIntoSentences() 함수에서 약어나 소수점을 문장 끝으로 잘못 인식
- 예시 케이스:
  * "Dr. Smith went to..." → "Dr." / "Smith went to..." 분리됨
  * "The value is 3.14159..." → "The value is 3." / "14159..." 분리됨
  * "e.g., i.e., etc." 같은 약어들도 분리될 수 있음
- 발생 상황: 복수 문장 텍스트 번역 시
- 영향도: 중간 (번역 품질 저하)
- 우선순위: 수정 필요

해결됨:spliteIntoSentence함수의 소수점 로직 개선.

일련번호 2025-10-18-0930 **번역문의 라텍스 문장 표기 시에 단어마다 줄바꿈이 들어가는 버그**
- 증상: 번역문에서 라텍스 표기 시 앞뒤로 줄바꿈이 들어감.
- 예시 케이스:
  * " m = c^2 -> \n m \n \n = \n \n c^2 \n
- 발생 상황: 라텍스가 들어간 모든 문장들에서 "원문 밑에 표기"모드로 변역했을 시 발생
- 영향도:중간 (번역 품질 저하.)
- 우선순위: 긴급 수정 필요.

해결됨: 
1. restoreLatexInTranslation 함수에서 플레이스홀더 주변 공백 제거 로직 추가
2. translateTextWithLatexProtection 함수에서 LaTeX 복원 시 공백 정리 강화
3. cleanLatexSpacing 유틸리티 함수 추가로 LaTeX 수식 주변 불필요한 공백 체계적 제거
4. applyElementTranslation에서 번역문 설정 시 LaTeX 공백 정리 적용
5. CSS에서 LaTeX 수식 공백 처리 강화 (word-spacing, letter-spacing 정규화)

일련번호 2025-10-18-1030 **LaTeX 분수 및 그리스 문자 번역 문제**
- 증상 1: 분수가 "x=−b±b2−4ac2a" 형태로 일반 텍스트로 표기됨
- 증상 2: 그리스 문자 나열이 중간에 잘리고 번역이 완료되지 않음  
- 발생 상황: 인라인 LaTeX 수식과 긴 텍스트 번역 시
- 영향도: 높음 (수식 가독성 완전 상실)
- 우선순위: 긴급 수정 필요

해결됨:
1. translateTextWithLatexProtection에 인라인 LaTeX 수식 \(...\), \[...\] 보호 패턴 추가
2. translateLongText 함수에서 LaTeX 포함 텍스트 감지 시 보호 번역 우선 사용
3. 긴 텍스트 분할 시 각 청크별로 LaTeX 보호 적용
4. 분할 지점에 수학/과학 텍스트 친화적 패턴 추가 (' are ', ' represent ', ' used in ' 등)
5. 그리스 문자 나열 등 특수 텍스트의 안전한 분할 보장

