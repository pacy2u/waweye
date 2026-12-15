'use strict';
const { departuresHandler } = require('../lib/handler');
module.exports = (req, res) => departuresHandler(req, res);
