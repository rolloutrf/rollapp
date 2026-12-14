import "dotenv/config";
import dotenv from "dotenv";
import { readFile } from "node:fs/promises";
import { productionRollsDatabase } from "./rolls-database.mjs";
import { readPlaceListingSpacePlan } from "./place-listing-space-plan.mjs";
import { describePlaceListing } from "../shared/modules/catalog-marketplace/place-listing-description.js";
const args=process.argv.slice(2);
if(args.some(arg=>!["--apply","--descriptions-only"].includes(arg))||args.includes("--descriptions-only")&&!args.includes("--apply"))
 throw new Error("Use node scripts/seed-place-listings.mjs [--apply [--descriptions-only]]");
const apply=args.includes("--apply");
const descriptionsOnly=args.includes("--descriptions-only");
dotenv.config({path:".env.local",override:false,quiet:true});
process.env.PG_POOL_SIZE="1";
const {seed:file,targetSpaceBySlug}=await readPlaceListingSpacePlan();
const enrichment=JSON.parse(await readFile(new URL("./seed-data/places-spb-yandex-enrichment.json",import.meta.url),"utf8"));
if(!file||typeof file.space!=="string"||!file.space)throw new Error("Seed file must define a string space");
const enrichmentBySlug=new Map((Array.isArray(enrichment?.places)?enrichment.places:[]).map(place=>[place?.slug,place]));
const places=(Array.isArray(file.places)?file.places:[]).map(place=>{
 const match=enrichmentBySlug.get(place?.slug);
 const yandex=match?.match?.status==="matched"?match.yandex:null;
 let enriched=place;
 if(yandex?.yandexUrl){
  const links=(Array.isArray(place.links)?place.links:[]).filter(link=>link?.type!=="yandex-maps");
  links.push({
   type:"yandex-maps",url:yandex.yandexUrl,id:yandex.id??"",title:yandex.title??"",address:yandex.fullAddress||yandex.address||"",
   coordinates:Array.isArray(yandex.coordinates)?yandex.coordinates:null,
   categories:Array.isArray(yandex.categories)?yandex.categories:[],rating:yandex.rating??null,ratingCount:yandex.ratingCount??null,
   reviewCount:yandex.reviewCount??null,workingTimeText:yandex.workingTimeText??"",phones:Array.isArray(yandex.phones)?yandex.phones:[],
   urls:Array.isArray(yandex.urls)?yandex.urls:[],socialLinks:Array.isArray(yandex.socialLinks)?yandex.socialLinks:[],
   imageUrl:(Array.isArray(yandex.photoUrls)?yandex.photoUrls[0]:null)||yandex.photoUrl,
   photoUrls:Array.isArray(yandex.photoUrls)?yandex.photoUrls:[],
  });
  const addresses=Array.isArray(place.addresses)&&place.addresses.some(Boolean)
   ?place.addresses
   :[yandex.address||yandex.fullAddress].filter(Boolean);
  enriched={...place,addresses,links};
 }
 return {...enriched,space:targetSpaceBySlug.get(place.slug)||file.space,description:describePlaceListing(enriched)};
});
for(const place of places){
 if(!place||typeof place.slug!=="string"||!place.slug||typeof place.name!=="string"||!place.name)
  throw new Error("Each place requires non-empty string slug and name");
 if(typeof place.description!=="string"||!place.description)throw new Error(`Place ${place.slug} requires a description`);
}
const db=await productionRollsDatabase();
try {
 console.log("Verified production target:",db.target);
 const spaces=[...new Set([file.space,...targetSpaceBySlug.values()])];
 const seedSlugs=places.map(place=>place.slug);
 const existing=await db.query("SELECT space,COUNT(*)::int AS count FROM place_listings WHERE space=ANY($1::text[]) AND slug=ANY($2::text[]) GROUP BY space ORDER BY space",[spaces,seedSlugs]);
 const storedLocations=await db.query("SELECT slug,space FROM place_listings WHERE slug=ANY($1::text[]) ORDER BY slug,space",[seedSlugs]);
 const locationsBySlug=new Map();
 for(const row of storedLocations.rows)locationsBySlug.set(row.slug,[...(locationsBySlug.get(row.slug)||[]),row.space]);
 const misplaced=places.filter(place=>{
  const locations=locationsBySlug.get(place.slug)||[];
  return locations.length!==1||locations[0]!==place.space;
 }).map(place=>({slug:place.slug,expected:place.space,stored:locationsBySlug.get(place.slug)||[]}));
 const storedEnrichment=await db.query(`SELECT
   COUNT(*) FILTER (WHERE EXISTS(
     SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(listing.links)='array' THEN listing.links ELSE '[]'::jsonb END) AS existing(link)
     WHERE link->>'type'='yandex-maps'
   ))::int AS yandex_count,
   COUNT(*) FILTER (WHERE EXISTS(
     SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(listing.links)='array' THEN listing.links ELSE '[]'::jsonb END) AS existing(link)
     WHERE link->>'type'='yandex-maps' AND COALESCE(link->>'imageUrl','')<>''
   ))::int AS photo_count,
   COUNT(*) FILTER (WHERE EXISTS(
     SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(listing.links)='array' THEN listing.links ELSE '[]'::jsonb END) AS existing(link)
     WHERE link->>'type'='yandex-maps' AND jsonb_typeof(link->'coordinates')='array'
       AND jsonb_array_length(link->'coordinates')=2
   ))::int AS coordinate_count
   FROM place_listings AS listing WHERE listing.space=ANY($1::text[]) AND listing.slug=ANY($2::text[])`,[spaces,seedSlugs]);
 const storedDescriptions=await db.query(`SELECT
   COUNT(*) FILTER (WHERE btrim(description)='')::int AS blank_count,
   COUNT(*) FILTER (WHERE btrim(description)<>'')::int AS described_count
   FROM place_listings WHERE space=ANY($1::text[]) AND slug=ANY($2::text[])`,[spaces,seedSlugs]);
 const enrichedCount=places.filter(place=>place.links?.some(link=>link?.type==="yandex-maps")).length;
 const existingCount=existing.rows.reduce((sum,row)=>sum+row.count,0);
 console.log(`Seed file: ${places.length} places, ${enrichedCount} matched with Yandex Maps (source=${file.source||""}); place_listings now: ${existingCount} rows across ${existing.rows.map(row=>`${row.space}=${row.count}`).join(", ")||"none"}`);
 console.log(`Space plan: ${places.length-misplaced.length} aligned, ${misplaced.length} require migration${misplaced.length?` (${misplaced.slice(0,8).map(place=>place.slug).join(", ")}${misplaced.length>8?", …":""})`:""}.`);
 console.log(`Stored enrichment: ${storedEnrichment.rows[0].yandex_count} Yandex Maps links, ${storedEnrichment.rows[0].photo_count} photos, ${storedEnrichment.rows[0].coordinate_count} coordinates.`);
 console.log(`Stored descriptions: ${storedDescriptions.rows[0].described_count} present, ${storedDescriptions.rows[0].blank_count} blank; seed projection: ${places.length} present.`);
 if(!apply) {
  console.log("READ ONLY dry-run. --apply requires separate explicit authorization; --descriptions-only limits it to blank descriptions. place_waitlist is untouched.");
 } else {
  if(misplaced.length)throw new Error(`Place spaces are not aligned; check node scripts/move-product-place-listings.mjs with and without --food (${misplaced.length} rows)`);
  let updated=0;
  for(let index=0;index<places.length;index+=50){
   const batch=places.slice(index,index+50);
   await db.transaction(async client=>{
    for(const place of batch){
     const yandexLink=place.links.find(link=>link?.type==="yandex-maps");
     const result=descriptionsOnly
      ?await client.query(`UPDATE place_listings
        SET description=$3
        WHERE space=$1 AND slug=$2 AND btrim(description)=''`,[place.space,place.slug,place.description])
      :await client.query(`UPDATE place_listings
        SET description=CASE WHEN btrim(description)='' THEN $3 ELSE description END,
            links=CASE WHEN $4::jsonb IS NULL THEN links ELSE COALESCE((
              SELECT jsonb_agg(link)
              FROM jsonb_array_elements(CASE WHEN jsonb_typeof(links)='array' THEN links ELSE '[]'::jsonb END) AS existing(link)
              WHERE link->>'type' IS DISTINCT FROM 'yandex-maps'
            ),'[]'::jsonb)||jsonb_build_array($4::jsonb) END
        WHERE space=$1 AND slug=$2`,[place.space,place.slug,place.description,yandexLink?JSON.stringify(yandexLink):null]);
     updated+=result.rowCount;
    }
   });
  }
  const expected=descriptionsOnly?storedDescriptions.rows[0].blank_count:places.length;
  if(updated!==expected)throw new Error(`Expected to update ${expected} existing place listings, updated ${updated}.`);
  console.log(descriptionsOnly
   ?`Filled ${updated} blank descriptions across ${spaces.join(", ")}. Existing descriptions, other listing fields and waitlist counters were preserved.`
   :`Filled blank descriptions and refreshed Yandex Maps data on ${updated} existing place listings across ${spaces.join(", ")}. Existing descriptions, other listing fields and waitlist counters were preserved.`);
 }
}finally{await db.pool.end();}
