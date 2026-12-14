// Imported before the app so the payment provider is configured at module load.
process.env.PAYMENT_PROVIDER = 'razorpay'
process.env.RAZORPAY_KEY_ID = 'rzp_test_stubkey'
process.env.RAZORPAY_KEY_SECRET = 'stub_key_secret_9f3a'
process.env.RAZORPAY_WEBHOOK_SECRET = 'stub_webhook_secret_71bc'
process.env.PAY_RATE_MAX = '1000'
