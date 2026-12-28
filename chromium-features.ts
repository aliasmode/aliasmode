// On Windows these Autofill checks can trigger failed logons (event 4625) on fresh profiles (#351).
export const WINDOWS_AUTOFILL_CHECKS = ["AutofillAiWalletPrivatePasses", "AutofillAmbientAutofill"] as const;
