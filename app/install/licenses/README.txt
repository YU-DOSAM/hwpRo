hwpRo 저작권과 오픈소스 고지
==============================

hwpRo
  Copyright (c) 2026 YU-DOSAM. All rights reserved.
  hwpRo 자체 코드(서버·화면·설치 파일)는 저작권자의 허락 없이 복제·수정·배포할 수 없습니다.
  아래 오픈소스는 각자의 라이선스를 따릅니다.

한글 문서 형식 고지
  본 제품은 한글과컴퓨터의 한글 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다.
  "한글", "한컴", "HWP", "HWPX"는 주식회사 한글과컴퓨터의 등록 상표입니다.
  hwpRo는 한글과컴퓨터와 제휴·후원·승인 관계가 없는 독립 제품입니다.


이 프로그램에 들어 있는 오픈소스
--------------------------------

1. rhwp (HWP/HWPX 엔진과 편집기, Edward Kim)
   라이선스: MIT                          → rhwp-LICENSE.txt
   rhwp 가 쓰는 Rust 크레이트·npm 패키지·글꼴 목록 → rhwp-THIRD_PARTY_LICENSES.md
   hwpRo 는 rhwp 를 고쳐 씁니다(엔진 패치, 편집기 연결). 고친 부분도 MIT 조건을 따릅니다.

2. 이음오피스(IeumOffice, github.com/pblsketch/openoffice) 엔진 패치 3개
   (각주 영역을 본문 아래로, 합친 칸 채우기, 바탕쪽 이어받기)
   라이선스: Apache License 2.0           → Apache-2.0.txt
   hwpRo 가 rhwp 0.8 위에 옮겨 적용했습니다(원저자 정보는 패치에 그대로 둠).

3. Node.js (hwpRo.exe 안의 실행기)
   라이선스: MIT 와 Node.js 가 포함한 구성 요소의 라이선스 → Node.js-LICENSE.txt

4. CanvasKit (canvaskit-wasm, Google)
   라이선스: BSD 3-Clause                → canvaskit-LICENSE.txt

5. @noble/hashes
   라이선스: MIT                          → noble-hashes-LICENSE.txt

6. qrcode-generator (회원 안내의 QR, Kazuhiko Arase)
   라이선스: MIT                          → qrcode-generator-LICENSE.txt

7. 글꼴 (화면 표시용, dist\studio\fonts)
   Pretendard, Noto Sans KR, Noto Serif KR, 나눔명조, 나눔고딕, 나눔고딕코딩,
   고운바탕, 고운돋움, D2Coding, Spoqa Han Sans, Source Han Serif K(옛한글 일부)
   라이선스: SIL Open Font License 1.1    → OFL-1.1.txt, SourceHanSerifK-OFL.txt
             (글꼴마다의 저작권 표시는 글꼴 파일 안의 정보에 있습니다)
   Latin Modern Math
   라이선스: GUST Font License            → GUST-Font-License.txt

   라이선스 전문이 없는 글꼴(카페24 써라운드·슈퍼매직, 행복고딕)은 설치 파일에서 뺐습니다.
   글꼴을 더 쓰려면 사용 설명서의 '글꼴 더하기'를 보십시오.
