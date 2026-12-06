var createError = require('http-errors');
var express = require('express');
var path = require('path');
var cookieParser = require('cookie-parser');
var logger = require('morgan');
var expressLayouts = require('express-ejs-layouts');
var mongoose = require('mongoose');
var session = require('express-session');
var MongoStore = require('connect-mongo');
var User = require('./models/user');

require('dotenv').config();

if (process.env.NODE_ENV === 'production' && !process.env.SESSION_SECRET) {
    throw new Error('SESSION_SECRET must be set in the production environment.');
}

// express
var indexRouter = require('./routes/index');
var app = express();

app.set('trust proxy', 1);
app.set('views', path.join(__dirname, 'views'));
app.set('view engine', 'ejs');
app.use(expressLayouts);
app.set('layout', 'layout');

app.use(logger('dev'));
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

// mongodb
if (process.env.MONGODB_URI) {
    mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 })
        .then(function() {
            console.log('Connected to MongoDB');
            console.log('Database:', mongoose.connection.name);
            console.log('Host:', mongoose.connection.host);
        })
        .catch(function(error) {
            console.error('MongoDB connection failed:', error.name);
        });
} else {
    console.log('MONGODB_URI is not set. The pages will load, but database features cannot be used.');
}

// keep login sessions in mongodb so they work after a server restart
app.use(session({
    name: 'tableup.sid',
    secret: process.env.SESSION_SECRET || 'tableup-development-session-secret',
    resave: false,
    saveUninitialized: false,
    store: process.env.MONGODB_URI ? MongoStore.create({
        mongoUrl: process.env.MONGODB_URI,
        collectionName: 'sessions'
    }) : undefined,
    cookie: {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 1000 * 60 * 60 * 24
    }
}));

// make the logged-in user available to the page templates
app.use(async function(req, res, next) {
    res.locals.currentUser = null;

    if (req.session.userId && mongoose.connection.readyState === 1) {
        try {
            res.locals.currentUser = await User.findById(req.session.userId)
                .select('displayName username')
                .lean();
        } catch (error) {
            return next(error);
        }
    }

    next();
});

app.use('/', indexRouter);

app.use(function(req, res, next) {
  next(createError(404));
});

app.use(function(err, req, res, next) {
  res.locals.message = err.message;
  res.locals.error = req.app.get('env') === 'development' ? err : {};
  res.status(err.status || 500);
  res.render('error', { title: 'Error' });
});

module.exports = app;
