import { catalogView, cardDetail } from "./card-catalog.js";
const root=document.querySelector("#cards-gallery");
function render(){const q=new URLSearchParams(location.search);root.innerHTML=q.has("card")?cardDetail(q.get("card")):catalogView(q.get("category")||"roles");}
document.addEventListener("click",event=>{const b=event.target.closest("[data-do]");if(!b)return;const url=new URL(location.href);url.search="";if(b.dataset.do==="card-detail")url.searchParams.set("card",b.dataset.card);else if(b.dataset.do==="cards")url.searchParams.set("category",b.dataset.category);else return;history.pushState({},"",url);render();window.scrollTo({top:220,behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});});
window.addEventListener("popstate",render);
render();
