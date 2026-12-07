# Proxy do Daniel -> app

O app responde em `http://disparos-app:3000` dentro da rede `PROXY_NETWORK`.

## Se o proxy for Caddy (Caddyfile)
```
infnet039.int.infnet.com.br {
	tls /certs/cert.pem /certs/key.pem      # ou o que já estiver lá
	@naoEventos not path /api/eventos
	encode @naoEventos zstd gzip
	reverse_proxy disparos-app:3000 {
		flush_interval -1
	}
}

webhook-disparos-whatsapp.infnet.edu.br {
	@webhook path /api/webhooks/zapi/*
	handle @webhook {
		reverse_proxy disparos-app:3000
	}
	handle {
		respond 404
	}
}
```

## Se o proxy for nginx
```
server {
    listen 443 ssl;
    server_name infnet039.int.infnet.com.br;
    # ssl_certificate ... (os que já estiverem configurados)
    location / {
        proxy_pass http://disparos-app:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
    }
    location = /api/eventos {            # tempo real (SSE): sem buffer
        proxy_pass http://disparos-app:3000;
        proxy_set_header Host $host;
        proxy_buffering off;
        proxy_read_timeout 1h;
    }
}
server {
    listen 443 ssl;
    server_name webhook-disparos-whatsapp.infnet.edu.br;
    # ssl_certificate ... (certificado público desse domínio)
    location /api/webhooks/zapi/ {
        proxy_pass http://disparos-app:3000;
        proxy_set_header Host $host;
    }
    location / { return 404; }
}
```
