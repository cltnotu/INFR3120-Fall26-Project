// express and mongodb
var express = require('express');
var mongoose = require('mongoose');
var bcrypt = require('bcryptjs');
var Reservation = require('../models/reservation');
var User = require('../models/user');
var router = express.Router();
const { isSlotFree, createBooking } = require('../services/calendar');

router.get('/', async function(req, res, next) {
  try {
    var reservations = [];
    var databaseReady = mongoose.connection.readyState === 1;

    if (databaseReady) {
      reservations = await Reservation.find().sort({ createdAt: -1 }).lean();
    }

    console.log('Reservation saved');
    console.log('Database:', mongoose.connection.name);
    console.log('Collection:', Reservation.collection.name);

    res.render('index', {
      title: 'Home',
      reservations: reservations,
      databaseReady: databaseReady
    });
  } catch (error) {
    next(error);
  }
});

// show the registration page
router.get('/register', function(req, res) {
  res.render('register', {
    title: 'Register',
    message: ''
  });
});

// save a new user account
router.post('/register', async function(req, res, next) {
  var username = typeof req.body.username === 'string' ? req.body.username.trim().toLowerCase() : '';
  var email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  var displayName = typeof req.body.displayName === 'string' ? req.body.displayName.trim() : '';
  var password = typeof req.body.password === 'string' ? req.body.password : '';

  if (!username || !/^\S+@\S+\.\S+$/.test(email) || !displayName || password.length < 8) {
    return res.status(400).render('register', {
      title: 'Register',
      message: 'Please complete all fields. Password must be at least 8 characters.'
    });
  }

  if (mongoose.connection.readyState !== 1) {
    return res.status(503).render('register', {
      title: 'Register',
      message: 'The database is currently unavailable. Please try again later.'
    });
  }

  try {
    var existingUser = await User.findOne({
      $or: [{ username: username }, { email: email }]
    });

    if (existingUser) {
      return res.status(409).render('register', {
        title: 'Register',
        message: 'That username or email is already registered.'
      });
    }

    var hashedPassword = await bcrypt.hash(password, 10);

    await User.create({
      username: username,
      email: email,
      displayName: displayName,
      password: hashedPassword
    });

    res.redirect('/login?registered=1');
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).render('register', {
        title: 'Register',
        message: 'That username or email is already registered.'
      });
    }
    console.log("THE REAL REGISTER ERROR:", error);
    next(error);
  }
});

// show the login page
router.get('/login', function(req, res) {
  var message = req.query.registered === '1' ? 'Registration successful. You can now log in.' : '';

  res.render('login', {
    title: 'Login',
    message: message
  });
});

// check the user's login details
router.post('/login', async function(req, res, next) {
  var username = typeof req.body.username === 'string' ? req.body.username.trim().toLowerCase() : '';
  var password = typeof req.body.password === 'string' ? req.body.password : '';

  if (!username || !password) {
    return res.status(400).render('login', {
      title: 'Login',
      message: 'Please enter your username and password.'
    });
  }

  try {
    var user = await User.findOne({ username: username });

    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).render('login', {
        title: 'Login',
        message: 'Incorrect username or password.'
      });
    }

    // create a new session after a successful login
    req.session.regenerate(function(error) {
      if (error) {
        return next(error);
      }

      req.session.userId = user._id.toString();
      req.session.currentUser = user;

      req.session.save(function(saveError) {
        if (saveError) {
          return next(saveError);
        }
        console.log("LOGIN SUCCESSFUL FOR:", req.session.currentUser);
        res.redirect('/');
      });
    });
  } catch (error) {
    next(error);
  }
});

// log the user out
router.post('/logout', function(req, res, next) {
  req.session.destroy(function(error) {
    if (error) {
      return next(error);
    }
    res.clearCookie('tableup.sid');
    res.redirect('/');
  });
});


// cancel a reservation (logged-in users only)
router.post('/reservation/delete/:id', async function(req, res, next) {
  if (!req.session.userId) {
    return res.redirect('/login');
  }

  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(404).render('error', { title: 'Not Found', message: 'Reservation not found.' });
  }

  try {
    await Reservation.findByIdAndDelete(req.params.id);
    res.redirect('/');
  } catch (error) {
    next(error);
  }
});

router.get('/survey', function(req, res, next) {
  res.render('survey', {
    title: 'Reserve a Table',
    error: null
  });
});

router.post('/survey', async function(req, res, next) {
  var groupSize = Number(req.body.groupSize);
  var arrivalTime = typeof req.body.arrivalTime === 'string' ? req.body.arrivalTime.trim() : '';
  var arrivalDate = req.body.arrivalDate;
  var guestName = req.body.guestName || 'Guest';

  // 1. Basic validation
  if (!Number.isSafeInteger(groupSize) || groupSize < 1 ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(arrivalTime) || !arrivalDate) {
    return res.status(400).render('survey', {
      title: 'Reserve a Table',
      error: 'Please enter a valid name, date, number of guests, and arrival time.'
    });
  }

  // 2. Format the date and time for Google Calendar
  const startDateTime = new Date(`${arrivalDate}T${arrivalTime}:00`).toISOString();
  const endDateTime = new Date(new Date(startDateTime).getTime() + 60 * 60 * 1000).toISOString(); // 1 hour later

  try {
    // 3. Check Google Calendar
    const free = await isSlotFree(startDateTime, endDateTime);
    if (!free) {
      return res.status(400).render('survey', {
        title: 'Reserve a Table',
        error: 'Sorry, that time slot is already booked. Please pick another.'
      });
    }

    // 4. Create the calendar event
    await createBooking(guestName, groupSize, startDateTime, endDateTime);

    // 5. Save to MongoDB
    if (mongoose.connection.readyState === 1) {
      await Reservation.create({
        groupSize: groupSize,
        arrivalTime: arrivalTime
      });
    }

    res.redirect('/');
  } catch (error) {
    console.error(error);
    res.status(500).render('survey', {
      title: 'Reserve a Table',
      error: 'Could not connect to the calendar. Please try again later.'
    });
  }
});


module.exports = router;
