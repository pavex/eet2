/** Address of the EET 2.0 sale registration service (interface v4). */
export enum EET2Environment {
    /** Live registration of sales. */
    Production = 'https://trzbyeet.gov.cz/eet/services/EETServiceSOAP/v4',
    /** Public test service, answers like production but registers nothing. */
    Playground = 'https://pg.trzbyeet.gov.cz/eet/services/EETServiceSOAP/v4'
}
