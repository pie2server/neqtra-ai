{
	# Links and the live-event connection carry tokens after the "?", so that part is not logged
	log {
		format filter {
			wrap json
			fields {
				request>uri regexp `\?.*` ""
				request>headers>Referer delete
			}
		}
	}
}

{$APP_DOMAINS} {
	reverse_proxy web:80
}
