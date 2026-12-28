import { gmail } from '@pentacrm/connector-gmail';
import { googleAdsDataManager } from '@pentacrm/connector-google-ads-data-manager';
import { googleAdsLeadForms } from '@pentacrm/connector-google-ads-lead-forms';
import { ConnectorRegistry } from '@pentacrm/connector-sdk';

/** Every connector in the product. Adding one means writing its package and naming it here. */
export const connectors = new ConnectorRegistry([gmail, googleAdsLeadForms, googleAdsDataManager]);
