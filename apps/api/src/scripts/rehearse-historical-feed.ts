import assert from "node:assert/strict";
import {createPool} from "../db.js";
import {deliverDueInternalEventFeedBatch} from "../commerce/internal-event-feed.js";

// Explicitly synthetic, hosted-CI-only; never connect to an actual merchant DB.
if(process.env.GITHUB_ACTIONS!=="true"||process.env.RUNNER_ENVIRONMENT!=="github-hosted"||
 process.env.DATABASE_URL!=="postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_upgrade_restored_ci"){
 throw new Error("Historical feed rehearsal is restricted to the disposable upgrade database.");
}
const pool=createPool();
try{
 const scope=await pool.query<{db:string;migrations:number}>("SELECT current_database() AS db,(SELECT count(*)::int FROM lightworld_schema_migrations WHERE state='APPLIED') AS migrations");
 assert.deepEqual(scope.rows,[{db:"tradeos_upgrade_restored_ci",migrations:82}]);
 const before=await pool.query<{event_type:string;aggregate_type:string;count:number}>(`SELECT event_type,aggregate_type,count(*)::int AS count FROM outbox_events WHERE published_at IS NULL GROUP BY 1,2 ORDER BY 1,2`);
 assert.deepEqual(before.rows,[{event_type:"PURCHASE_RECEIVED",aggregate_type:"PURCHASE",count:1},{event_type:"SALE_COMPLETED",aggregate_type:"SALE",count:5}]);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM business_event_feed")).rows[0].n,0);
 const concurrent=await Promise.all([deliverDueInternalEventFeedBatch(pool,3),deliverDueInternalEventFeedBatch(pool,3)]);
 assert.equal(concurrent.reduce((n,r)=>n+r.acknowledged,0),6);
 assert.ok(concurrent.every(r=>r.retrying===0&&r.reviewRequired===0));
 assert.equal((await deliverDueInternalEventFeedBatch(pool)).selected,0);
 const verified=await pool.query(`SELECT count(*)::int AS n FROM outbox_events o JOIN business_event_feed f ON f.outbox_event_id=o.id AND f.business_id=o.business_id AND f.branch_id IS NOT DISTINCT FROM o.branch_id AND f.aggregate_type=o.aggregate_type AND f.aggregate_id=o.aggregate_id AND f.event_type=o.event_type AND f.occurred_at=o.occurred_at WHERE o.published_at IS NOT NULL`);
 assert.equal(verified.rows[0].n,6);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM business_event_feed")).rows[0].n,6);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM outbox_events WHERE published_at IS NULL")).rows[0].n,0);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM internal_event_feed_attempts")).rows[0].n,0);
 console.log("Six synthetic historical sale and purchase events delivered to real internal feed; exact acknowledgement and replay verified.");
}finally{await pool.end();}
