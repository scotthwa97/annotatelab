"use strict";
// The same line icons are used throughout the toolbars and image list.
const icons = {
  folder:"M3 5h7l2 2h9v12H3Z M3 10h18",
  down:"m6 9 6 6 6-6", left:"m15 5-7 7 7 7",right:"m9 5 7 7-7 7",
  check:"m5 12 4 4 10-10", close:"M6 6l12 12M6 18 18 6",
  download:"M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  import:"M12 16V4m-5 5 5-5 5 5M4 15v5h16v-5",
  search:"M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM15.5 15.5 21 21",
  include:"M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8 12h8m-4-4v8",
  exclude:"M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8 12h8",
  box:"M3 3h4v4H3Z M17 3h4v4h-4Z M3 17h4v4H3Z M17 17h4v4h-4ZM7 5h10M5 7v10M19 7v10M7 19h10",
  brush:"M10 14 19 3q3-1 2 2l-8 11M10 14q-5-1-5 4l-2 3q10 1 10-5Z",
  erase:"M5 19 2 16a2 2 0 0 1 0-2L13 3a2 2 0 0 1 3 0l5 5a2 2 0 0 1 0 2L12 19H5ZM7 9l8 7M12 19h9",
  pan:"M7 12V5a1.6 1.6 0 0 1 3.2 0v5-7a1.6 1.6 0 0 1 3.2 0v7-6a1.6 1.6 0 0 1 3.2 0v7-4a1.6 1.6 0 0 1 3.2 0v8q0 7-7 7-4 0-6-3l-4-6q-1-3 2-2l2.2 2",
  undo:"M4 10h10a6 6 0 1 1 0 12h-3M4 10l6-6M4 10l6 6",
  redo:"M20 10H10a6 6 0 1 0 0 12h3M20 10l-6-6M20 10l-6 6",
  help:"M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM9.5 9a2.5 2.5 0 1 1 4 2q-1.5 1-1.5 2M12 16h.01",
  minus:"M5 12h14",plus:"M5 12h14M12 5v14",
  fit:"M3 9V4h5M16 4h5v5M21 15v5h-5M8 20H3v-5",
  eye:"M2 12Q12-3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
  hide:"m3 3 18 18M6 7q-2 1-4 5 6 8 13 6M9 5q7-1 13 7l-3 4M10 10q-2 5 4 4",
  trash:"M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7",
  spark:"m10 3 2.5 6.5L19 12l-6.5 2.5L10 21l-2.5-6.5L1 12l6.5-2.5ZM19 2v6M16 5h6",
  done:"M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8 12l3 3 5-6",
  skipped:"M5 6l9 6-9 6ZM18 6v12",
  file:"M5 3h10l5 5v13H5ZM14 3v6h6M9 13h7M9 17h5"
};
function icon(name) {
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("viewBox","0 0 24 24");
  svg.setAttribute("aria-hidden","true");
  const line=document.createElementNS(svg.namespaceURI,"path");
  line.setAttribute("d",icons[name]);
  svg.append(line);
  return svg;
}
for(const marker of document.querySelectorAll("[data-icon]")) marker.replaceWith(icon(marker.dataset.icon));
