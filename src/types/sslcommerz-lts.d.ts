declare module "sslcommerz-lts" {
  export default class SSLCommerzPayment {
    constructor(store_id: string, store_passwd: string, live?: boolean);
    init(data: Record<string, unknown>): Promise<{
      status?: string;
      GatewayPageURL?: string;
      failedreason?: string;
    }>;
    validate(data: { val_id: string }): Promise<{
      status?: string;
      tran_id?: string;
      val_id?: string;
      amount?: string;
      store_amount?: string;
      bank_tran_id?: string;
      card_type?: string;
      currency_type?: string;
    }>;
  }
}