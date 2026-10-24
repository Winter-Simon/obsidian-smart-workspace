export class App {}
export class FileSystemAdapter { getBasePath(){ return "D:/Files Center/Agent Work Space/smart-workspace-test-vault"; } }
export class Modal {
  constructor(app) {
    this.app=app;
    this.modalEl=document.querySelector("#modal-root");
    this.contentEl=this.modalEl.querySelector(".modal-content");
  }
  close(){}
}
export class Setting {}
export function setIcon(element,name) {
  element.replaceChildren();
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("width","14");svg.setAttribute("height","14");svg.setAttribute("aria-hidden","true");
  const path=document.createElementNS("http://www.w3.org/2000/svg","path");
  path.setAttribute("d","M4 12h16");svg.append(path);element.append(svg);
}
