import test from "node:test";
import assert from "node:assert/strict";
import {decodePublicSnapshot, snapshotPage} from "../src/features/universities/public-snapshot.mjs";
const catalog = {records:[],total:0,facets:{},next_cursor:null};
const as_of = "2026-12-16T00:00:00Z";
const now = Date.parse(as_of);
const filters = {searchTerms:[],provinces:[],cities:[],programType:"",majors:[],languages:[],intake:[],minAnnualCny:null,maxAnnualCny:null,sort:"recommended",cursor:0,limit:20};
test("rejects partial and malformed public exports", () => {
 assert.throws(()=>decodePublicSnapshot({schema_version:1,catalog:{...catalog,total:1}}));
 assert.throws(()=>decodePublicSnapshot({schema_version:1,catalog:{...catalog,next_cursor:1}}));
});
test("serves public filters and defers personalized ordering", () => {
 const decoded=decodePublicSnapshot({schema_version:1,as_of,catalog},now);
 assert.equal(snapshotPage(decoded,filters).total,0);
 assert.equal(snapshotPage(decoded,{...filters,searchTerms:["test"]}).total,0);
 assert.equal(snapshotPage(decoded,{...filters,sort:"eligibility"}),null);
});
test("falls back to live data when the public snapshot expires", () => {
 const snapshot={schema_version:1,as_of,catalog};
 assert.throws(()=>decodePublicSnapshot(snapshot,now+86_400_001));
 assert.throws(()=>decodePublicSnapshot(snapshot,now-300_001));
});

test("filters and orders comparable public tuition", () => {
 const record=(id,amount)=>({public_id:id,city:"Shanghai",province:"Shanghai",university_name:{en:id},program:{offer_status:"Available",name:{en:"Chinese"},catalog_type:"language",majors:[],languages:[],academic_fields:[],intakes:[],fees:[{fee_type:"tuition",presence_status:"specified",currency:"CNY",fee_period:"semester",amount}]}});
 const data={records:[record("B",9000),record("A",5000)],total:2};
 const page=snapshotPage(data,{...filters,searchTerms:["chinese"],cities:["Shanghai"],maxAnnualCny:12000,sort:"price_asc"});
 assert.equal(page.total,1);assert.equal(page.records[0].public_id,"A");
});
