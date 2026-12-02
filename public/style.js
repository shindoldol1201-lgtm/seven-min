// 화풍: 기본은 도트(저해상도 + 디더링). ?hd 로 예전 매끈한 화면.
export const PIXEL = !new URLSearchParams(location.search).has('hd');
