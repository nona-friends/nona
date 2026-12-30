// Public test keys from crypto-keys.ts in the same order (RFC 7517 A.2 RSA
// and P-256, RFC 6979 A.2.6 P-384, RFC 8037 A.1 Ed25519). Generated with
// Node.js 26.9.0 (OpenSSL 3.5.8) using createPrivateKey({key, format:
// "jwk"}).export({type:"pkcs8", format:"der", cipher, passphrase}).
// Array passwords are raw Buffer bytes. Each export has a random salt and IV.
export const encrypted = [
    {
        cipher: "aes-256-cbc",
        password: "tést🔐",
        der: "MIIFNTBfBgkqhkiG9w0BBQ0wUjAxBgkqhkiG9w0BBQwwJAQQOfkGF+20ddk1LmZp+g2IRQICCAAwDAYIKoZIhvcNAgkFADAdBglghkgBZQMEASoEEGj6FOqn9ZTLGRBGcsseYNQEggTQdSeDI1aYtzWmmsvvQSPRHx7cF9hCnZZSsEwTff0b1Ly6Vn0YsoPLqzIQ+cT9j0t1vDbTUx467QztLm4YT5lsC6ptJjxbTgEEshjJSx5EVMK2tg67J/A2OsXJ7iGI8ssUYQmpRV+CmrreACUyXNOzENrA5Khwq2p+DH0e3VA7vfQm6CbdbteoiasNPXGGPyQGUBHluHxdq+z1uRj9GMA5G36WxBO5aJnBrUrp2veEpYnV29j3wshv4FuTE8N2rSrT6yMIOvjz9N30vzGGhUrooo/GY9wHn2SPpjILqyOn5QH3OC94jcJxhuF7jM/GOTGlxksFG0B46cBKU/MbvICQZS7d6O2wytcGRoUqmavNRSY5RBIhRvCL7V2GFpECodgJRUCH/ej++J6SFe7njGhujRrn4fPmPp8cfbpXGoezLJ4JDiRiTS60veqz9HHY4Vsmq3Pd5w15phaFMkwQ2NpltzOEXf7SV+8gWcy0usZtUFr76BdGH9ikm3dtoBhzkiHc6Z7iNkxYPbti0nio0G6sjdRNYnOSJvSJrvXgZzp73+dl7BXMyIHfL7AbyHEWg4MLAuM/xd800znC13IzEMGEIXDNIvdi/RBYkU1kZ9WxgQtc+IRxpwjEaGbeH8b09X5OR3BLoabRzOPNxbqzVObV0sbUlR3hDk8U9NwiqbZ7FdrlHLh+5LlIICXA/fTmyhCvWJ/V2vDdUQRsjGj7GIQFNZ72b/c3lqJ/jxgemso2hrTXIBOv+DFpCCWgs7hE1UGJfo2MqtdGR8rvIy8zmCzEp4Cv4GIhfdtJMhWL8TbuXkGCtNOUngCckw8RB9wl/3DDjrGvG9c3u96QKuoLivLkkac2Lt+0FTJQoGXIbUtVlI2dcTBFREEXOcFJEVuUrMeTJXhyx/DeGTdUYu6ZVLhAmyohImnk4pVB4BbqTca0ssLYgL4A5ZpGZd6kHo1k4mawMo+iLdULtIY0+NJ1t7nehi/kEpWOG45GGm53fXOdF88oS/Vul6gRcSZpkoqg1Xz5Awqnk+NdVohFyr4r761qc0TrH5hCw0zqNLTn7FBJDL+BglhHSW/HtDspDvsUKzCuMRXJ+ogtVS17ddo2GqpK4cVMOJ6wktIj8gbnvHEiGjojJQFGSupdrz06NPW4GX/ELBlVQ8fwuyNQ2k9pB2cONd+riHz810nEXRzb6reHUzH4sr9JckxyXzvce6ZBkcnzfP5YwvQmBDb85p2RhJrCqoni6BZEiCx6NhoFnQ/pazbI4GDqIzI8BSpXaD5pz4wDB7X0eivUaxjMxpECsYEptkMS0J1EYrn3ECCGyHOuggK2SHKlMl/fJJCd3MGg/Rs7Cp2Wbk8ApSbuJP/oxX4NQzAZiyFrmbMUTV8bmfHzK6t0nuDSKxpaEKb2zUiRvB45BL3H6YnK7Y8o/lwbfrKliddZ8ASwAvt5x+AcYRDsitwDl7CwU65EHrmUq54+q8RjKZaIhcvvvsgFIodoNI4xl4JDTNV4w/1SSFQOsEK9gX8axjoJdekeVexoqscS+k5NbHHwWu8UKMzeGaChGfjQXwFeYY1qGrKYqnMlrfg5haCprf7/l6Yf9igLhPYzrPLExgpNrunUm9ASErZNBq6Ax2zSsdR33kzuTrmbf8UPSy4=",
    },
    {
        cipher: "aes-128-cbc",
        password: [0, 255, 66, 0, 168],
        der: "MIH0MF8GCSqGSIb3DQEFDTBSMDEGCSqGSIb3DQEFDDAkBBBnVpdK9o7mcFiOI//bUXBDAgIIADAMBggqhkiG9w0CCQUAMB0GCWCGSAFlAwQBAgQQux/Y7Chbj65wHRwrhh01PgSBkKadynOWcGqwl/sUMUCQ/43Tokt5fAEvpBaRAuHLw+XzmwtPmA6oxOBm622QC0lyweUu43ek8kHpPqZal23EK+U3ICAXgGRTOsVyonpy9txArc18NRN8ZSSe4jUUfxj/W+Sb1P1HUHBs3Ddg4S1ew2BDjMM5MZ5Dvvk9Jk9a40B/5MHT3P82/pbJqbcGpSXDtQ==",
    },
    {
        cipher: "aes-192-cbc",
        password: "pkcs8-test",
        der: "MIIBJDBfBgkqhkiG9w0BBQ0wUjAxBgkqhkiG9w0BBQwwJAQQMTF65/onnt6VqH2ZXdhspgICCAAwDAYIKoZIhvcNAgkFADAdBglghkgBZQMEARYEEHcUm53YIMWlfyjOjs90GQIEgcCk29azOGLHiEqwAwcUfP+D1RDgpwcgRt2y89iIC18VITZaSUnoOvB0AdZDfbVz3qodMjUauTVegdqJbrvVDryVDvCbTU8hJqnTHDugZHILJUcKLb2UWVfQxqxMIQQf3JN6ZH+geex0/ZjC8zQtSgbQT1sFRhI3l8Ix8Dh5mV86/CruAvzMMbP9+E/4swq8L0rEj3GG4Wo0hz5uWEBTpa/BAsiwOpSAsBn4fjUkhLkvVlsMfXH7bWIv8Z7CnTJke4k=",
    },
    {
        cipher: "aes-256-cbc",
        password: [255, 0, 222, 128],
        der: "MIGjMF8GCSqGSIb3DQEFDTBSMDEGCSqGSIb3DQEFDDAkBBC2TCBmww6ofashu+J7GoP1AgIIADAMBggqhkiG9w0CCQUAMB0GCWCGSAFlAwQBKgQQ9CXTRmO3ffH5VeQbEUPfiQRAeJBo/DCRGg/LDt3GEQrbcPPCGlmu6iNCjKCsTEPE2BDMp8qRyjiGaj5k02kT+Ax6Bxmc+PBLEwZQzPgkg1EeRw==",
    },
] as const;
