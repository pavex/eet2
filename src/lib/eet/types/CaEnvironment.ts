/** Address of the CA EET API that renews cash register certificates. */
export enum CaEnvironment {
    /** Live certificates. */
    Production = 'https://ca.caeet.gov.cz/api',
    /** Test environment. */
    Test = 'https://ca.test.caeet.gov.cz/api',
    /** Trial environment. */
    Trial = 'https://ca.zkus.caeet.gov.cz/api'
}
