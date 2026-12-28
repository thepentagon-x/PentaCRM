#!/bin/sh
# Runs before Nginx starts. A domain name gets a certificate from Let's Encrypt, which Nginx requests and renews itself.
# "localhost" cannot have one, so it gets one made here, and browsers warn about it.
set -eu
dir=/var/lib/certificates
if [ "$SITE_ADDRESS" = localhost ]; then
	if [ ! -s "$dir/localhost.pem" ]; then
		apk add --no-cache --quiet openssl
		openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 825 -subj /CN=localhost \
			-addext subjectAltName=DNS:localhost -keyout "$dir/localhost.key" -out "$dir/localhost.pem" 2>/dev/null
	fi
	cat > /etc/nginx/certificate.conf <<-END
		ssl_certificate $dir/localhost.pem;
		ssl_certificate_key $dir/localhost.key;
	END
	exit
fi
cat > /etc/nginx/conf.d/issuer.conf <<END
acme_issuer letsencrypt {
	uri ${ACME_DIRECTORY:-https://acme-v02.api.letsencrypt.org/directory};
	state_path $dir/letsencrypt;
	accept_terms_of_service;
}
END
cat > /etc/nginx/certificate.conf <<'END'
acme_certificate letsencrypt;
ssl_certificate $acme_certificate;
ssl_certificate_key $acme_certificate_key;
ssl_certificate_cache max=2;
END
