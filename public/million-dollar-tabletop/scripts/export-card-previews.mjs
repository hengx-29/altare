import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

// 制作时可选依赖，不参与游戏运行；可以传入本机已有 sharp 模块目录。
const supplied=process.argv.find(a=>a.startsWith("--sharp="))?.slice(8);
const sharp=createRequire(import.meta.url)(supplied || "sharp");
const root=new URL("../assets/",import.meta.url);
const manifest=JSON.parse(await readFile(new URL("cards/manifest.json",root)));
for(const face of manifest.faces){
  const input=await readFile(new URL(face.file,root));
  const output=new URL(face.file.slice(0,-4)+".webp",root);
  await sharp(input).webp({quality:94}).toFile(fileURLToPath(output));
}
async function sheet(name,faces,cols){
  const w=252,h=352,gap=16,rows=Math.ceil(faces.length/cols);
  const images=await Promise.all(faces.map(async(f,i)=>({input:await sharp(await readFile(new URL(f.file,root))).resize(w,h,{fit:"contain",background:"#19251f"}).png().toBuffer(),left:gap+(i%cols)*(w+gap),top:gap+Math.floor(i/cols)*(h+gap)})));
  const data=await sharp({create:{width:cols*(w+gap)+gap,height:rows*(h+gap)+gap,channels:3,background:"#19251f"}}).composite(images).png().toBuffer();
  await writeFile(new URL(`cards/${name}-preview.png`,root),data);
}
await sheet("roles",manifest.faces.filter(c=>c.category==="roles"),6);
await sheet("loot",manifest.faces.filter(c=>c.category==="loot"),7);
await sheet("aids",manifest.faces.filter(c=>["aids","cash","backs"].includes(c.category)),6);
console.log(`已渲染验证并导出 ${manifest.faces.length} 个 WebP 牌面与3张总览图。`);
