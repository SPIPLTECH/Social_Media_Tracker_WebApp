/** The six districts of the Vidarbha East campaign region, in display order. */
export const CAMPAIGN_DISTRICTS = ["Nagpur", "Gondia", "Gadchiroli", "Bhandara", "Chandrapur", "Wardha"] as const;
export type CampaignDistrict = (typeof CAMPAIGN_DISTRICTS)[number];
