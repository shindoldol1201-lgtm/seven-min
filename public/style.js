// 기본은 고화질. 주소 뒤에 ?pixel 을 붙이면 도트 모드.
export const PIXEL = new URLSearchParams(location.search).has('pixel');
