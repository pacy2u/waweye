'use strict';
const { nearStopsHandler } = require('../lib/handler');
module.exports = (req, res) => nearStopsHandler(req, res);
