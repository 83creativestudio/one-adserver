import { db } from './store.ts';
import { servePlacement } from './delivery.ts';

export type AdsenseDelivery = {provider:'adsense';client:string;slot:string;width:number;height:number};

export async function serveConfiguredPlacement(placementId:string, now = new Date(), draw = Math.random(), allowAdsense = true, onPublisher?:(client:string)=>void) {
  const placement = await db().prepare('SELECT p.source_mode,p.adsense_slot,p.adsense_share,p.width,p.height,pr.kind,pr.adsense_client FROM placements p JOIN properties pr ON pr.id=p.property_id WHERE p.id=?').get(placementId) as {source_mode:string;adsense_slot:string;adsense_share:number;width:number;height:number;kind:string;adsense_client:string}|undefined;
  if (!placement) return undefined;
  if(allowAdsense && placement.kind==='website' && placement.adsense_client)onPublisher?.(placement.adsense_client);
  const google: AdsenseDelivery | null = placement.kind === 'website' && placement.adsense_client && placement.adsense_slot
    ? {provider:'adsense',client:placement.adsense_client,slot:placement.adsense_slot,width:Number(placement.width),height:Number(placement.height)} : null;
  if (!allowAdsense && placement.source_mode === 'adsense') return null;
  if (allowAdsense && google && (placement.source_mode === 'adsense' || (placement.source_mode === 'rotate' && draw < Number(placement.adsense_share) / 100))) return google;
  const banner = await servePlacement(placementId, now);
  if (allowAdsense && banner === null && google && placement.source_mode === 'rotate') return google;
  return banner;
}
