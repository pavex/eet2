import type { Amount } from '../types/Amount'


/** One sale to register; the protocol attribute of each field is in its comment. */
export interface Sale {
    /** `eic_popl`: EIČ of the taxpayer, `CZ` and 8 to 10 digits. */
    eic: string
    /** `eic_poverujiciho`: EIČ of the taxpayer who delegated the registration. */
    delegatingEic?: string
    /** `povereni_vice_popl`: the cash register registers sales of more taxpayers. */
    delegatedByMoreTaxpayers?: boolean
    /** `id_jednotky`: number of the registration unit (evidenční jednotka, e.g. a shop) assigned in MOJE daně (DIS+), 1 to 999999999. */
    registrationUnitId: number | string
    /** `id_pokl`: cash register id, at most 20 characters. */
    registerId: string
    /** `porad_cis`: receipt number, unique within the cash register, at most 25 characters. */
    receiptNumber: string
    /** `dat_trzby`: when the sale happened; a string must already be `YYYY-MM-DDThh:mm:ss+hh:mm`. */
    soldAt: Date | string
    /** `celk_trzba`: total amount of the sale. */
    total: Amount
    /** `urceno_cerp_zuct`: amount meant for later drawing or settlement (deposits, vouchers). */
    forLaterDrawing?: Amount
    /** `cerp_zuct`: amount drawn from an earlier deposit or voucher. */
    drawn?: Amount
}
