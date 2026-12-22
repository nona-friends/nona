import http from 'node:http';
let connections = 0;
const server = http.createServer({headersTimeout: 300, requestTimeout: 300,
    connectionsCheckingInterval: 25}, (req, res) => {
    req.on('error', () => {});
    if (req.url === '/metrics') {
        res.end(JSON.stringify(process.memoryUsage()));
    } else if (req.url === '/stop') {
        res.end('ok');
        server.close(() => console.log('cleanup', connections,
            server._receiveCount, server._receiveTimer === null));
    } else {
        req.resume();
        req.on('end', () => { res.setHeader('Content-Length', '2'); res.end('ok'); });
    }
});
server.on('connection', socket => { connections++; socket.on('error', () => {}); });
server.listen(0, '127.0.0.1', () => console.log('ready', server.address().port));
