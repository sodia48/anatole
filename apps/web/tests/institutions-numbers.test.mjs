import assert from "node:assert/strict";
import {test} from "node:test";
import {display} from "../components/institutions/display.ts";

test("Institutions · fr-CA et en-CA",()=>{
 for(const [n,fr,en] of [[950,"950","950"],[12450,"12,45 k","12.45K"],[892799,"892,8 k","892.8K"],[1032471,"1,03 M","1.03M"],[607119181,"607,12 M","607.12M"],[1940885915,"1,94 G","1.94B"],[999999,"1 M","1M"]]){
  assert.equal(display(n,"fr")[0],fr);
  assert.equal(display(n,"en")[0],en);
 }
 assert.equal(display(443259525419,"fr","USD")[0],"443,26 G$ US");
 assert.equal(display(57500000000000,"en","USD")[0],"US$57.5T");
 assert.equal(display(-1032471,"fr","",true)[0],"−1,03 M");
 assert.equal(display(892799,"fr","",true)[0],"+892,8 k");
 assert.equal(display(0,"fr")[0],"0");
 assert.equal(display(null,"fr"),null);
 assert.equal(display("4840206.700000","en","USD")[1],"US$4,840,206.7");
});
