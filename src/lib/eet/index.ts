// Client of EET 2.0, the Czech registration of sales from 1 January 2027
// (interface v4): sends a signed sale and returns its verified confirmation
// (EET2Client), reads cash register certificates from .p12
// (CashRegisterCertificate) and renews them through CA EET
// (CertificateAuthority). See README.md.

export { CashRegisterCertificate } from './CashRegisterCertificate'
export { CertificateAuthority } from './CertificateAuthority'
export { EET2Client } from './EET2Client'
export { formatAmount, formatDate } from './EET2Client/SaleMessage'
export { EET2Error, INVALID_INPUT, SIGNATURE_INVALID, TEMPORARY_ERROR } from './EET2Error'
export type { CertificateAuthorityOptions } from './interfaces/CertificateAuthorityOptions'
export type { IssuedCertificate } from './interfaces/IssuedCertificate'
export type { RenewalStatus } from './interfaces/RenewalStatus'
export type { Sale } from './interfaces/Sale'
export type { SendOptions } from './interfaces/SendOptions'
export type { SendResult } from './interfaces/SendResult'
export type { Amount } from './types/Amount'
export { CaEnvironment } from './types/CaEnvironment'
export { EET2Environment } from './types/EET2Environment'
export { RenewalState } from './types/RenewalState'
