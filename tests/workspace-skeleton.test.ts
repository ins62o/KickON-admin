import test from "node:test";
import assert from "node:assert/strict";
import {readdirSync,readFileSync} from "node:fs";

test("active admin sources have no skeleton loading components or styles",()=>{
  const files=readdirSync("src",{recursive:true,encoding:"utf8"}).filter(file=>/\.(?:css|tsx?)$/.test(file));
  for(const file of files){
    const source=readFileSync(`src/${file}`,"utf8");
    const legacy=source.match(/\b\w+Skeleton\b|\b(?:skeleton-[\w-]+|[\w-]+-skeleton)\b/)?.[0];
    assert.equal(legacy,undefined,file);
  }
});
